import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "./client";
import { UserFacingError } from "./errors";
import { MEETING_CHANNEL } from "./meeting-channel";
import { createTask, getMeetingTasks, type TaskChange } from "./tasks";
import { circleMembers, circleRoles, circles, circleTasks, eventAgendaItems, eventDeclines, eventRsvps, events, meetingAttendance, meetingGuestAttendees, meetingSessions, meetingTopicNotes, memberPhotos, members } from "./schema";
import { MAX_AGENDA_ITEMS, validateAgendaItem } from "@/lib/agenda.util";
import { eventEndsAt } from "@/lib/events.util";
import { MEETING_RUN_GRACE_MS, canRunMeeting, canSendMinutes, defaultFacilitator, MAX_MEETING_GUESTS, guestFirstName, lastStep, normalizeGuestEmail, stepAfterTopicAdded, stepAfterTopicMoved, stepAfterTopicRemoved, validateGuestAttendee, validateNotes } from "@/lib/meeting-session.util";
import { localDay } from "@/lib/recurrence.util";
import { dueCell, type TaskInput } from "@/lib/tasks.util";
import type { MinutesEmailData } from "@/lib/email/templates.util";
import type { AgendaItem, CircleTask, MeetingGuest, MeetingSession } from "@/lib/types";

/* A meeting being held, its circle's members' alone: this file is where that's
   held to. Every call checks the meeting is an approved, uncancelled meeting of
   a circle the member belongs to, and to anyone else it doesn't exist. One
   facilitator moves it on and finishes it (the circle's Facilitator, unless
   they're not there: any attendee can take over). Attendance is
   marked present (meeting_attendance), which also RSVPs them. Notes are plain Markdown, last write wins. Like the rest of lib/db it
   takes the acting member's id and never reads the session itself. */

export class MeetingError extends UserFacingError {}

const GONE = "That meeting doesn't exist.";

type EventRow = typeof events.$inferSelect;
type SessionRow = typeof meetingSessions.$inferSelect;

async function isMember(tx: Tx | typeof db, circleId: string, memberId: number): Promise<boolean> {
  const [row] = await tx
    .select({ id: circleMembers.memberId })
    .from(circleMembers)
    .where(and(eq(circleMembers.circleId, circleId), eq(circleMembers.memberId, memberId)));
  return !!row;
}

// the meeting's event, if it's one this member may run: reported as missing otherwise
async function loadMeeting(tx: Tx, memberId: number, eventId: string, lock = false): Promise<EventRow> {
  const query = tx.select().from(events).where(eq(events.id, eventId));
  const [row] = await (lock ? query.for("update") : query);
  if (!row || row.kind !== "meeting" || row.approvedAt === null || row.cancelledAt !== null || !(await isMember(tx, row.circleId, memberId))) throw new MeetingError(GONE);
  return row;
}

/* Guests, oldest first, each with the photo of the member whose email they
   gave, if one has since joined and uploaded one. The email itself never
   leaves this file. */
async function readGuests(tx: Tx | typeof db, eventId: string): Promise<MeetingGuest[]> {
  const rows = await tx
    .select({ id: meetingGuestAttendees.id, name: meetingGuestAttendees.name, photoUpdatedAt: memberPhotos.updatedAt })
    .from(meetingGuestAttendees)
    .leftJoin(members, sql`lower(${members.email}) = ${meetingGuestAttendees.email}`)
    .leftJoin(memberPhotos, eq(memberPhotos.memberId, members.id))
    .where(eq(meetingGuestAttendees.eventId, eventId))
    .orderBy(asc(meetingGuestAttendees.createdAt), asc(meetingGuestAttendees.id));
  // first names only, even for a row written before that was the rule
  return rows.map((r) => ({ id: r.id, name: guestFirstName(r.name), ...(r.photoUpdatedAt ? { photoVersion: r.photoUpdatedAt.getTime() } : {}) }));
}

async function readSession(tx: Tx | typeof db, eventId: string): Promise<MeetingSession | null> {
  const [s] = await tx.select().from(meetingSessions).where(eq(meetingSessions.eventId, eventId));
  if (!s) return null;
  const topics = await tx.select().from(meetingTopicNotes).where(eq(meetingTopicNotes.eventId, eventId)).orderBy(asc(meetingTopicNotes.position));
  const attendees = await tx.select({ id: meetingAttendance.memberId }).from(meetingAttendance).where(eq(meetingAttendance.eventId, eventId));
  return {
    eventId,
    guests: await readGuests(tx, eventId),
    status: s.status,
    step: s.step,
    facilitatorId: s.facilitatorId,
    attendees: attendees.map((a) => a.id).sort((a, b) => a - b),
    tasks: await getMeetingTasks(tx, eventId),
    topics: topics.map((t) => ({ id: t.id, position: t.position, category: t.category, title: t.title, ...(t.details !== null ? { details: t.details } : {}), notes: t.notes })),
    startedAt: s.startedAt.toISOString(),
    ...(s.finishedAt ? { finishedAt: s.finishedAt.toISOString() } : {}),
    rev: s.rev,
    ...(s.minutesEditedBy !== null ? { minutesEditedBy: s.minutesEditedBy } : {}),
    ...(s.minutesEditedAt ? { minutesEditedAt: s.minutesEditedAt.toISOString() } : {}),
    ...(s.minutesSentBy !== null ? { minutesSentBy: s.minutesSentBy } : {}),
    ...(s.minutesSentAt ? { minutesSentAt: s.minutesSentAt.toISOString() } : {}),
  };
}

// announces a change to whoever's streaming the meeting (lib/db/meeting-stream.ts);
// sent inside the writing transaction, so only a committed change is heard
const announce = (tx: Tx, eventId: string) => tx.execute(sql`select pg_notify(${MEETING_CHANNEL}, ${eventId})`);

async function bump(tx: Tx, eventId: string, set: Partial<typeof meetingSessions.$inferInsert> = {}) {
  await tx.update(meetingSessions).set({ ...set, rev: sql`${meetingSessions.rev} + 1` }).where(eq(meetingSessions.eventId, eventId));
  await announce(tx, eventId);
}

/* Runs a change to a started meeting under a lock on its session, and returns
   the session as it is afterwards. */
async function change(memberId: number, eventId: string, fn: (tx: Tx, session: SessionRow, event: EventRow) => Promise<void>): Promise<MeetingSession> {
  return db.transaction(async (tx) => {
    const event = await loadMeeting(tx, memberId, eventId);
    const [session] = await tx.select().from(meetingSessions).where(eq(meetingSessions.eventId, eventId)).for("update");
    if (!session) throw new MeetingError("This meeting hasn't started.");
    await fn(tx, session, event);
    const after = await readSession(tx, eventId);
    if (!after) throw new MeetingError(GONE);
    return after;
  });
}

function assertLive(session: SessionRow) {
  if (session.status !== "live") throw new MeetingError("This meeting has finished.");
}

function assertFacilitator(session: SessionRow, memberId: number) {
  if (session.facilitatorId !== memberId) throw new MeetingError("Only the facilitator can do that.");
}

async function attends(tx: Tx, eventId: string, memberId: number): Promise<boolean> {
  const [row] = await tx.select({ id: meetingAttendance.memberId }).from(meetingAttendance).where(and(eq(meetingAttendance.eventId, eventId), eq(meetingAttendance.memberId, memberId)));
  return !!row;
}

// whether the member may see this meeting at all, started or not (the stream's
// gate: to anyone else it doesn't exist)
export async function memberHasMeeting(memberId: number, eventId: string): Promise<boolean> {
  return db.transaction((tx) =>
    loadMeeting(tx, memberId, eventId).then(
      () => true,
      () => false
    )
  );
}

// a meeting's session (null before it starts) and who may see it, for the hub
// to hand on to those streaming it; null if there's no such meeting
export async function getMeetingForFanout(eventId: string): Promise<{ session: MeetingSession | null; memberIds: number[] } | null> {
  const [row] = await db.select().from(events).where(eq(events.id, eventId));
  if (!row || row.kind !== "meeting" || row.approvedAt === null || row.cancelledAt !== null) return null;
  const memberIds = (await db.select({ id: circleMembers.memberId }).from(circleMembers).where(eq(circleMembers.circleId, row.circleId))).map((r) => r.id);
  return { session: await readSession(db, eventId), memberIds };
}

// the session, if the member is in the meeting's circle and it has started
export async function getMeetingSession(memberId: number, eventId: string): Promise<MeetingSession | null> {
  return db.transaction(async (tx) => {
    const loaded = await loadMeeting(tx, memberId, eventId).then(
      () => true,
      () => false
    );
    return loaded ? readSession(tx, eventId) : null;
  });
}

// being at a meeting is an RSVP, and replaces having said you couldn't go
async function markGoing(tx: Tx, eventId: string, memberId: number): Promise<void> {
  await tx.delete(eventDeclines).where(and(eq(eventDeclines.eventId, eventId), eq(eventDeclines.memberId, memberId)));
  await tx.insert(eventRsvps).values({ eventId, memberId }).onConflictDoNothing();
}

/* Starts the meeting, or joins it if it's already going: from its start time
   until a day after its end, once. The agenda is copied into it, the
   facilitator is the circle's Facilitator (or, if there's none, whoever
   pressed the button), and whoever starts it is there. */
export async function startMeeting(memberId: number, eventId: string, now: Date = new Date()): Promise<MeetingSession> {
  return db.transaction(async (tx) => {
    const event = await loadMeeting(tx, memberId, eventId, true);
    const existing = await readSession(tx, eventId);
    if (existing) {
      if (existing.status === "finished") throw new MeetingError("This meeting has finished.");
      return existing;
    }
    if (!canRunMeeting(event, now)) throw new MeetingError("A meeting can be run from its start time until a day after it ends.");
    const agenda = await tx.select().from(eventAgendaItems).where(eq(eventAgendaItems.eventId, eventId)).orderBy(asc(eventAgendaItems.position));
    if (agenda.length === 0) throw new MeetingError("This meeting has no agenda.");
    const [holder] = await tx
      .select({ id: circleRoles.memberId })
      .from(circleRoles)
      .where(and(eq(circleRoles.circleId, event.circleId), eq(circleRoles.label, "Facilitator")));
    const memberIds = (await tx.select({ id: circleMembers.memberId }).from(circleMembers).where(eq(circleMembers.circleId, event.circleId))).map((r) => r.id);
    await tx.insert(meetingSessions).values({ eventId, facilitatorId: defaultFacilitator(holder?.id ?? null, memberId, memberIds), startedAt: now });
    await tx.insert(meetingTopicNotes).values(agenda.map((a, position) => ({ eventId, position, category: a.category, title: a.title, details: a.details })));
    await tx.insert(meetingAttendance).values({ eventId, memberId });
    await markGoing(tx, eventId, memberId);
    await announce(tx, eventId);
    const started = await readSession(tx, eventId);
    if (!started) throw new MeetingError(GONE);
    return started;
  });
}

async function topicCount(tx: Tx, eventId: string): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(meetingTopicNotes).where(eq(meetingTopicNotes.eventId, eventId));
  return row?.count ?? 0;
}

// the facilitator moves the wizard to a step (see stepAt)
export async function setStep(memberId: number, eventId: string, step: number): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    assertFacilitator(session, memberId);
    const count = await topicCount(tx, eventId);
    if (!Number.isInteger(step) || step < 0 || step > lastStep(count)) throw new MeetingError("There's no such step.");
    await bump(tx, eventId, { step });
  });
}

/* Adds a topic to the end of the agenda as it stands in this meeting (the
   event's own agenda is left alone), for the people there to review before
   discussing. Any attendee may; where the wizard is follows (stepAfterTopicAdded). */
export async function addTopic(memberId: number, eventId: string, item: AgendaItem): Promise<MeetingSession> {
  const problem = validateAgendaItem(item);
  if (problem) throw new MeetingError(problem);
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to change the agenda.");
    const count = await topicCount(tx, eventId);
    if (count >= MAX_AGENDA_ITEMS) throw new MeetingError(`Keep the agenda to ${MAX_AGENDA_ITEMS} topics or fewer.`);
    const details = item.details?.trim();
    await tx.insert(meetingTopicNotes).values({ eventId, position: count, category: item.category, title: item.title.trim(), details: details ? details : null });
    await bump(tx, eventId, { step: stepAfterTopicAdded(session.step, count) });
  });
}

// takes a topic off the agenda, with whatever was written on it, and closes the gap
export async function removeTopic(memberId: number, eventId: string, topicId: string): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to change the agenda.");
    const [removed] = await tx.delete(meetingTopicNotes).where(and(eq(meetingTopicNotes.eventId, eventId), eq(meetingTopicNotes.id, topicId))).returning({ position: meetingTopicNotes.position });
    if (!removed) throw new MeetingError("There's no such topic.");
    const position = removed.position;
    // the key is (event, position), so the topics after it close up by way of
    // negatives, where no two ever share a position part-way
    await tx.update(meetingTopicNotes).set({ position: sql`-${meetingTopicNotes.position}` }).where(and(eq(meetingTopicNotes.eventId, eventId), sql`${meetingTopicNotes.position} > ${position}`));
    await tx.update(meetingTopicNotes).set({ position: sql`-${meetingTopicNotes.position} - 1` }).where(and(eq(meetingTopicNotes.eventId, eventId), sql`${meetingTopicNotes.position} < 0`));
    const count = await topicCount(tx, eventId);
    await bump(tx, eventId, { step: stepAfterTopicRemoved(session.step, count + 1, position) });
  });
}

/* Swaps a topic with the one above or below it, for the people there to put
   the agenda in the order it'll be run. Any attendee may; where the wizard is
   stays on the topic it was on. */
export async function moveTopic(memberId: number, eventId: string, topicId: string, by: -1 | 1): Promise<MeetingSession> {
  if (by !== -1 && by !== 1) throw new MeetingError("A topic moves one place at a time.");
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to change the agenda.");
    const [topic] = await tx.select({ position: meetingTopicNotes.position }).from(meetingTopicNotes).where(and(eq(meetingTopicNotes.eventId, eventId), eq(meetingTopicNotes.id, topicId)));
    if (!topic) throw new MeetingError("There's no such topic.");
    const count = await topicCount(tx, eventId);
    const from = topic.position;
    const to = from + by;
    if (to < 0 || to >= count) throw new MeetingError("It can't go any further that way.");
    // the key is (event, position): the first goes through -1 so no two share one
    const at = (position: number) => and(eq(meetingTopicNotes.eventId, eventId), eq(meetingTopicNotes.position, position));
    await tx.update(meetingTopicNotes).set({ position: -1 }).where(at(from));
    await tx.update(meetingTopicNotes).set({ position: from }).where(at(to));
    await tx.update(meetingTopicNotes).set({ position: to }).where(at(-1));
    await bump(tx, eventId, { step: stepAfterTopicMoved(session.step, count, from, to) });
  });
}

/* Deletes a task this meeting made, for when those there change their minds:
   any attendee, while it's live. Only a task of this meeting, so it can't be
   used to delete the circle's others. */
export async function removeMeetingTask(memberId: number, eventId: string, taskId: string): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to remove tasks.");
    const removed = await tx.delete(circleTasks).where(and(eq(circleTasks.id, taskId), eq(circleTasks.meetingEventId, eventId))).returning({ id: circleTasks.id });
    if (removed.length === 0) throw new MeetingError("That task isn't from this meeting.");
    await bump(tx, eventId);
  });
}

/* A task that comes out of the meeting, made by anyone there: an ordinary task
   of the meeting's circle (its rules and checks, lib/db/tasks.ts), marked as
   from this meeting so the minutes can list it. Returns the session and the
   task, with whoever it was just given to, for the caller to tell. */
export async function addMeetingTask(memberId: number, eventId: string, input: TaskInput): Promise<{ session: MeetingSession; task: CircleTask; assignedTo: number | null }> {
  let made: TaskChange | null = null;
  const session = await change(memberId, eventId, async (tx, session, event) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to add tasks.");
    made = await createTask(memberId, event.circleId, input, eventId, tx);
    await bump(tx, eventId);
  });
  const { task, assignedTo } = made as unknown as TaskChange;
  return { session, task, assignedTo };
}

// any attendee can take over as facilitator, in case the usual one isn't there
export async function takeOverFacilitator(memberId: number, eventId: string): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    if (!(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to take over.");
    await bump(tx, eventId, { facilitatorId: memberId });
  });
}

// marks a member present or not: anyone for themself, the facilitator for others
export async function setPresent(memberId: number, eventId: string, targetId: number, present: boolean): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session, event) => {
    assertLive(session);
    if (targetId !== memberId) assertFacilitator(session, memberId);
    if (!(await isMember(tx, event.circleId, targetId))) throw new MeetingError("They aren't a member of this circle.");
    if (present) {
      await tx.insert(meetingAttendance).values({ eventId, memberId: targetId }).onConflictDoNothing();
      await markGoing(tx, eventId, targetId);
    } else {
      // their RSVP stays: it may be theirs from before the meeting
      await tx.delete(meetingAttendance).where(and(eq(meetingAttendance.eventId, eventId), eq(meetingAttendance.memberId, targetId)));
    }
    await bump(tx, eventId);
  });
}

/* Saves what's written about a topic, replacing it. While the meeting's live,
   its attendees write; once it's finished, any member of the circle can
   correct the minutes. Either way the editor and the time are recorded. */
export async function saveTopicNotes(memberId: number, eventId: string, topicId: string, notes: string): Promise<MeetingSession> {
  const problem = validateNotes(notes);
  if (problem) throw new MeetingError(problem);
  return change(memberId, eventId, async (tx, session) => {
    if (session.status === "live" && !(await attends(tx, eventId, memberId))) throw new MeetingError("Mark yourself present to take notes.");
    const updated = await tx
      .update(meetingTopicNotes)
      .set({ notes })
      .where(and(eq(meetingTopicNotes.eventId, eventId), eq(meetingTopicNotes.id, topicId)))
      .returning({ id: meetingTopicNotes.id });
    if (updated.length === 0) throw new MeetingError("There's no such topic.");
    await bump(tx, eventId, { minutesEditedBy: memberId, minutesEditedAt: new Date() });
  });
}

/* Corrects the minutes of a meeting that's finished: the notes of the topics
   that changed, saved together as one edit by this member. Only what's sent is
   written, so someone else's correction to another topic isn't undone by a
   copy that was out of date. Any member of the circle may; while the meeting's
   live the wizard's own notes (saveTopicNotes) are what's written. */
export async function saveMinutes(memberId: number, eventId: string, edits: { topicId: string; notes: string }[]): Promise<MeetingSession> {
  if (edits.length === 0) throw new MeetingError("There's nothing to save.");
  if (new Set(edits.map((e) => e.topicId)).size !== edits.length) throw new MeetingError("A topic can only be edited once.");
  for (const edit of edits) {
    const problem = validateNotes(edit.notes);
    if (problem) throw new MeetingError(problem);
  }
  return change(memberId, eventId, async (tx, session) => {
    if (session.status !== "finished") throw new MeetingError("The minutes can be corrected once the meeting has finished.");
    for (const { topicId, notes } of edits) {
      const updated = await tx
        .update(meetingTopicNotes)
        .set({ notes })
        .where(and(eq(meetingTopicNotes.eventId, eventId), eq(meetingTopicNotes.id, topicId)))
        .returning({ id: meetingTopicNotes.id });
      if (updated.length === 0) throw new MeetingError("There's no such topic.");
    }
    await bump(tx, eventId, { minutesEditedBy: memberId, minutesEditedAt: new Date() });
  });
}

/* The facilitator closes the meeting; its minutes stay editable. With
   `sendMinutes` they're marked sent as it closes (the caller then emails them:
   see getMinutesNotice), so whoever finishes it may, Secretary or not. */
export async function finishMeeting(memberId: number, eventId: string, now: Date = new Date(), options: { sendMinutes?: boolean } = {}): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    assertFacilitator(session, memberId);
    await bump(tx, eventId, { status: "finished", finishedAt: now, ...(options.sendMinutes ? { minutesSentBy: memberId, minutesSentAt: now } : {}) });
  });
}

/* Marks a finished meeting's minutes as sent, by the circle's Secretary (or,
   while no member holds that role, its facilitator). They can be sent again
   after a correction; each send says when and by whom. The caller then emails
   them (getMinutesNotice). */
export async function sendMinutes(memberId: number, eventId: string, now: Date = new Date()): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session, event) => {
    if (session.status !== "finished") throw new MeetingError("Finish the meeting before sending its minutes.");
    const roles = await tx.select({ label: circleRoles.label, memberId: circleRoles.memberId }).from(circleRoles).where(eq(circleRoles.circleId, event.circleId));
    const people = (await tx.select({ id: circleMembers.memberId }).from(circleMembers).where(eq(circleMembers.circleId, event.circleId))).map((r) => r.id);
    if (!canSendMinutes(roles, people, session.facilitatorId, memberId)) throw new MeetingError("Only the Secretary can send the minutes, or the facilitator where there isn’t one.");
    await bump(tx, eventId, { minutesSentBy: memberId, minutesSentAt: now });
  });
}

/* What emailing a meeting's minutes needs, read when they go out: the minutes
   as they stand, and everyone they go to but whoever sent them: the circle's
   members and whoever was marked present (a member who's since left, say),
   each by the email they've left on, and the guests written in, by the email
   the facilitator gave (the one place it leaves this file). A guest who's a
   member too gets one copy, as a member. */
export async function getMinutesNotice(eventId: string, senderId: number): Promise<{ recipients: { memberId: number; email?: string; data: MinutesEmailData }[]; guests: { email: string; data: MinutesEmailData }[]; push: { eventId: string; title: string; circleName: string; senderName: string } } | null> {
  const [row] = await db.select().from(events).where(eq(events.id, eventId));
  const session = row ? await readSession(db, eventId) : null;
  if (!row || !session || session.status !== "finished") return null;
  const [circle] = await db.select({ name: circles.name }).from(circles).where(eq(circles.id, row.circleId));
  const circleName = circle?.name ?? "";
  const roster = (await db.select({ id: circleMembers.memberId }).from(circleMembers).where(eq(circleMembers.circleId, row.circleId))).map((r) => r.id);
  const ids = [...new Set([...roster, ...session.attendees])].filter((id) => id !== senderId);
  const wanted = [...new Set([...ids, senderId, ...session.tasks.flatMap((t) => (t.assigneeId !== undefined ? [t.assigneeId] : []))])];
  const people = await db.select({ id: members.id, name: members.name, email: members.email, notifyEmail: members.notifyEmail }).from(members).where(inArray(members.id, wanted));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const sender = nameOf.get(senderId) ?? "Someone";
  const today = localDay();
  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const shared: Omit<MinutesEmailData, "name" | "url"> = {
    circleName,
    title: row.title,
    date: row.date,
    start: row.start.slice(0, 5),
    end: row.end.slice(0, 5),
    senderName: sender,
    topics: session.topics.map((t) => ({ category: t.category, title: t.title, ...(t.details ? { details: t.details } : {}), notes: t.notes })),
    tasks: session.tasks.map((t) => {
      const due = dueCell(t, today);
      return { title: t.title, ...(t.assigneeId !== undefined && nameOf.get(t.assigneeId) ? { assignee: nameOf.get(t.assigneeId) as string } : {}), ...(due ? { due: due.text } : {}) };
    }),
    attendees: [...session.attendees.map((id) => nameOf.get(id)).filter((n): n is string => !!n), ...session.guests.map((g) => g.name)],
  };
  const byId = new Map(people.map((p) => [p.id, p]));
  const recipients = ids.flatMap((id) => {
    const p = byId.get(id);
    return p ? [{ memberId: id, ...(p.email && p.notifyEmail ? { email: p.email } : {}), data: { ...shared, name: p.name, url: `${base}/events/${eventId}` } }] : [];
  });
  // everyone with an account is told as a member, and the sender needs no copy
  const known = new Set(people.filter((p) => p.email && (ids.includes(p.id) || p.id === senderId)).map((p) => (p.email as string).toLowerCase()));
  const guestRows = await db.select({ name: meetingGuestAttendees.name, email: meetingGuestAttendees.email }).from(meetingGuestAttendees).where(eq(meetingGuestAttendees.eventId, eventId));
  const guests = guestRows.filter((g) => !known.has(g.email)).map((g) => ({ email: g.email, data: { ...shared, name: guestFirstName(g.name) } }));
  return { recipients, guests, push: { eventId, title: row.title, circleName, senderName: sender } };
}

/* A meeting no one finished is finished for them once its run window has
   closed (a day after it ended: canRunMeeting), so it doesn't stay live for
   ever and its minutes open to correction. Run by the notification poller;
   each session is locked and checked again as it's closed. Returns how many. */
export async function finishLapsedMeetings(now: Date = new Date()): Promise<number> {
  const live = await db
    .select({ eventId: meetingSessions.eventId, date: events.date, start: events.start, end: events.end })
    .from(meetingSessions)
    .innerJoin(events, eq(events.id, meetingSessions.eventId))
    .where(eq(meetingSessions.status, "live"));
  const lapsed = live.filter((m) => now.getTime() >= eventEndsAt(m).getTime() + MEETING_RUN_GRACE_MS);
  let finished = 0;
  for (const { eventId } of lapsed) {
    // one meeting's failure mustn't leave the rest of the batch live
    try {
      await db.transaction(async (tx) => {
        const [session] = await tx.select().from(meetingSessions).where(eq(meetingSessions.eventId, eventId)).for("update");
        if (!session || session.status !== "live") return;
        await bump(tx, eventId, { status: "finished", finishedAt: now });
        finished++;
      });
    } catch (error) {
      console.error(`Finishing lapsed meeting ${eventId} failed`, error);
    }
  }
  return finished;
}

/* Writes in someone who's there without an account: the facilitator, while the
   meeting's live. Their email isn't verified (the facilitator is vouching for
   who's in the room), and is kept only to put their photo beside the name
   should they ever join with it. The same address twice is one person. */
export async function addGuestAttendee(memberId: number, eventId: string, input: { name: string; email: string }): Promise<MeetingSession> {
  const problem = validateGuestAttendee(input);
  if (problem) throw new MeetingError(problem);
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    assertFacilitator(session, memberId);
    const [{ count } = { count: 0 }] = await tx.select({ count: sql<number>`count(*)::int` }).from(meetingGuestAttendees).where(eq(meetingGuestAttendees.eventId, eventId));
    if (count >= MAX_MEETING_GUESTS) throw new MeetingError(`A meeting can have up to ${MAX_MEETING_GUESTS} guests.`);
    const added = await tx
      .insert(meetingGuestAttendees)
      .values({ eventId, name: guestFirstName(input.name), email: normalizeGuestEmail(input.email) })
      .onConflictDoNothing()
      .returning({ id: meetingGuestAttendees.id });
    if (added.length === 0) throw new MeetingError("That email address is already on the list.");
    await bump(tx, eventId);
  });
}

// takes a guest off the list again (a slip of the keyboard), while it's live
export async function removeGuestAttendee(memberId: number, eventId: string, guestId: string): Promise<MeetingSession> {
  return change(memberId, eventId, async (tx, session) => {
    assertLive(session);
    assertFacilitator(session, memberId);
    const removed = await tx.delete(meetingGuestAttendees).where(and(eq(meetingGuestAttendees.eventId, eventId), eq(meetingGuestAttendees.id, guestId))).returning({ id: meetingGuestAttendees.id });
    if (removed.length === 0) throw new MeetingError("They aren't on the list.");
    await bump(tx, eventId);
  });
}

/* The photo of the member a guest's email now belongs to, for a member of the
   meeting's circle to see beside the name they were written in under. Served
   by guest rather than by member id, so what it shows is only "this person's
   face" and the browser never learns who they are, which the ordinary photo
   route (shared circles only) wouldn't allow anyway. Null if there's none. */
export async function getMeetingGuestPhoto(viewerId: number, eventId: string, guestId: string): Promise<{ data: Buffer; contentType: string } | null> {
  const allowed = await memberHasMeeting(viewerId, eventId);
  if (!allowed) return null;
  const [row] = await db
    .select({ data: memberPhotos.data, contentType: memberPhotos.contentType })
    .from(meetingGuestAttendees)
    .innerJoin(members, sql`lower(${members.email}) = ${meetingGuestAttendees.email}`)
    .innerJoin(memberPhotos, eq(memberPhotos.memberId, members.id))
    .where(and(eq(meetingGuestAttendees.eventId, eventId), eq(meetingGuestAttendees.id, guestId)));
  return row ?? null;
}
