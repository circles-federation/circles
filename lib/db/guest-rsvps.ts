import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lt, max, sql } from "drizzle-orm";
import { db, type Tx } from "./client";
import { UserFacingError } from "./errors";
import { eventForKey } from "./event-keys";
import { enqueueGuestConfirmation } from "./guest-notifications";
import { getVisibleEvent } from "./events";
import { getMemberByEmail, getMemberById } from "./members";
import { eventGuestRsvps, eventShareLinks, events, guestCodeRequests, guestNotifications } from "./schema";
import { cleanDeclineMessage, hasEnded, validateDeclineMessage } from "@/lib/events.util";
import { validateGuest, type GuestCodeProblem } from "@/lib/guest-rsvp.util";

/* Someone without an account RSVPs to an event from its share link
   (/e/[token]): a name and an email address, proved theirs by a code emailed
   to them, as an application's is. They're not a member and get no login; the
   row is the whole of it. Until the code is entered it's unconfirmed and no one
   sees it. Public, so every limit lives here rather than in the form: a code
   goes to whatever address is typed, which is someone's real inbox. */

export class GuestRsvpError extends UserFacingError {
  constructor(
    message: string,
    readonly why?: GuestCodeProblem
  ) {
    super(message);
  }
}

export const GUEST_CODE_MINUTES = 30;
const CODE_MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60_000;
// codes started for one event in an hour, so a link can't be used to mail the world
const STARTS_PER_EVENT_PER_HOUR = 50;

const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

// the event a link opens, if it is still one a guest can say they're going to:
// decided, not cancelled or over, and with plain RSVPs (a role is taken by a member)
async function openEventFor(token: string) {
  const opened = await eventForKey(token);
  if (!opened) throw new GuestRsvpError("That link doesn't lead to an event any more.");
  const { event, sharerId } = opened;
  if (event.cancelled) throw new GuestRsvpError("This event has been cancelled.");
  if (hasEnded(event)) throw new GuestRsvpError("This event is over.");
  if ((event.roles ?? []).length > 0) throw new GuestRsvpError("This event has roles to sign up for, which needs a Circles account.");
  return { event, invitedBy: sharerId };
}

// a code is good for half an hour, and in that time the event can be
// cancelled, taken off the public page, or the link to it stopped
async function assertStillOpen(eventId: string, invitedBy: number | null): Promise<void> {
  const [link] = invitedBy === null ? [] : await db.select({ token: eventShareLinks.token }).from(eventShareLinks).where(and(eq(eventShareLinks.eventId, eventId), eq(eventShareLinks.memberId, invitedBy), isNull(eventShareLinks.revokedAt)));
  await openEventFor(link?.token ?? eventId);
}

function cooldownError(lastSent: Date | null): string | null {
  const wait = lastSent ? RESEND_COOLDOWN_MS - (Date.now() - lastSent.getTime()) : 0;
  return wait > 0 ? `A code was just sent — check your inbox, or try again in ${Math.ceil(wait / 1000)} seconds.` : null;
}

// what a guest says: they're going, or they can't, with an optional note for the host
export interface GuestAnswer {
  declined: boolean;
  message?: string;
}

const GOING: GuestAnswer = { declined: false };

// the answer as stored, once it's been checked
function cleanAnswer(answer: GuestAnswer): { declined: boolean; message: string | null } {
  const problem = answer.declined ? validateDeclineMessage(answer.message) : null;
  if (problem) throw new GuestRsvpError(problem);
  return { declined: answer.declined, message: answer.declined ? cleanDeclineMessage(answer.message) : null };
}

// what follows from a confirmed answer: someone going is told, once; someone
// who can't go is owed no email, so nothing unsent still goes to them
async function settleAnswer(tx: Tx, id: string, declined: boolean): Promise<void> {
  if (declined) await tx.delete(guestNotifications).where(and(eq(guestNotifications.guestId, id), isNull(guestNotifications.sentAt)));
  else await enqueueGuestConfirmation(tx, id);
}

/* A code for this name and address, to be emailed by the caller, and the
   handle it's entered under. An address that's already confirmed for this event
   is sent one too (it's how they get back to their RSVP), but keeps the name it
   was confirmed with. Anyone can ask for one with anyone's address, so what
   comes back must never be the RSVP's id. */
export async function startGuestRsvp(token: string, name: string, email: string, answer: GuestAnswer = GOING, signedInMemberId: number | null = null): Promise<{ handle: string; code: string; email: string; eventTitle: string; declined: boolean }> {
  const problem = validateGuest(name, email);
  if (problem) throw new GuestRsvpError(problem);
  const { declined, message } = cleanAnswer(answer);
  const address = email.trim();
  const { event, invitedBy } = await openEventFor(token);
  // the address of a member is theirs to RSVP with by signing in, unless they
  // are signed in and can't see this event (so can't RSVP as a member)
  const me = signedInMemberId ? await getMemberById(signedInMemberId) : null;
  const ownAddress = !!me?.email && me.email.trim().toLowerCase() === address.toLowerCase() && !(await getVisibleEvent(me.id, event.id));
  if (!ownAddress && (await getMemberByEmail(address))) throw new GuestRsvpError("That email belongs to a Circles member. Sign in to RSVP.");

  const [sent] = await db.select({ lastSent: max(eventGuestRsvps.codeSentAt) }).from(eventGuestRsvps).where(sql`lower(${eventGuestRsvps.email}) = lower(${address})`);
  const wait = cooldownError(sent?.lastSent ?? null);
  if (wait) throw new GuestRsvpError(wait);

  const [started] = await db
    .select({ recent: count() })
    .from(eventGuestRsvps)
    .where(and(eq(eventGuestRsvps.eventId, event.id), gt(eventGuestRsvps.codeSentAt, new Date(Date.now() - 3_600_000))));
  if ((started?.recent ?? 0) >= STARTS_PER_EVENT_PER_HOUR) throw new GuestRsvpError("Lots of people are RSVPing at once — try again in a little while.");

  const code = newCode();
  const handle = randomUUID();
  const code_ = { codeHandle: handle, codeHash: hashCode(code), codeExpiresAt: new Date(Date.now() + GUEST_CODE_MINUTES * 60_000), codeAttempts: 0, codeSentAt: new Date(), pendingDeclined: declined, pendingMessage: message };
  const [existing] = await db
    .select({ id: eventGuestRsvps.id, confirmedAt: eventGuestRsvps.confirmedAt })
    .from(eventGuestRsvps)
    .where(and(eq(eventGuestRsvps.eventId, event.id), sql`lower(${eventGuestRsvps.email}) = lower(${address})`));
  const [row] = existing
    ? await db
        .update(eventGuestRsvps)
        .set({ ...code_, ...(existing.confirmedAt === null ? { name: name.trim(), invitedBy } : {}) })
        .where(eq(eventGuestRsvps.id, existing.id))
        .returning({ id: eventGuestRsvps.id })
    : await db
        .insert(eventGuestRsvps)
        .values({ id: randomUUID(), eventId: event.id, invitedBy, name: name.trim(), email: address, ...code_ })
        .returning({ id: eventGuestRsvps.id });
  if (!row) throw new GuestRsvpError("Something went wrong — try again in a moment.");
  return { handle, code, email: address, eventTitle: event.title, declined };
}

/* A browser that already confirmed this address, for any event, needn't prove
   it again: `knownIds` are the RSVPs it holds signed proof of (lib/guest-proof),
   so one with this address shows the address was confirmed here. The new
   RSVP's id is what's returned, and null when there's no such proof (the
   caller then sends a code as usual), so this never makes an RSVP for an
   address the browser hasn't confirmed. */
export async function confirmRememberedGuest(token: string, name: string, email: string, answer: GuestAnswer, knownIds: string[]): Promise<string | null> {
  if (knownIds.length === 0) return null;
  const problem = validateGuest(name, email);
  if (problem) throw new GuestRsvpError(problem);
  const { declined, message } = cleanAnswer(answer);
  const address = email.trim();
  const [proof] = await db
    .select({ id: eventGuestRsvps.id })
    .from(eventGuestRsvps)
    .where(and(inArray(eventGuestRsvps.id, knownIds), isNotNull(eventGuestRsvps.confirmedAt), sql`lower(${eventGuestRsvps.email}) = lower(${address})`))
    .limit(1);
  if (!proof) return null;
  const { event, invitedBy } = await openEventFor(token);
  // an address that has since become a member's is theirs to RSVP with by signing in
  if (await getMemberByEmail(address)) return null;
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(eventGuestRsvps)
      .where(and(eq(eventGuestRsvps.eventId, event.id), sql`lower(${eventGuestRsvps.email}) = lower(${address})`))
      .for("update");
    const settled = { confirmedAt: existing?.confirmedAt ?? new Date(), codeHash: null, codeHandle: null, codeExpiresAt: null, declined, message, pendingDeclined: null, pendingMessage: null };
    let id = existing?.id;
    // one still unconfirmed may have been started by anyone, so it takes this
    // request's name and inviter, not theirs
    const mine = existing && existing.confirmedAt === null ? { name: name.trim(), invitedBy } : {};
    if (id) await tx.update(eventGuestRsvps).set({ ...settled, ...mine }).where(eq(eventGuestRsvps.id, id));
    else {
      id = randomUUID();
      // no code was sent, so it mustn't count towards the limits on sending them
      await tx.insert(eventGuestRsvps).values({ id, eventId: event.id, invitedBy, name: name.trim(), email: address, codeSentAt: new Date(0), ...settled });
    }
    await settleAnswer(tx, id, declined);
    return id;
  });
}

// the name and address this browser last confirmed, to start the next RSVP with
export async function rememberedGuest(knownIds: string[]): Promise<{ name: string; email: string } | null> {
  if (knownIds.length === 0) return null;
  const [row] = await db
    .select({ name: eventGuestRsvps.name, email: eventGuestRsvps.email })
    .from(eventGuestRsvps)
    .where(and(inArray(eventGuestRsvps.id, knownIds), isNotNull(eventGuestRsvps.confirmedAt)))
    .orderBy(desc(eventGuestRsvps.confirmedAt))
    .limit(1);
  return row ?? null;
}

// a fresh code for an RSVP that's waiting on one. The link it was asked from
// goes into the email, so it must be a live one to that RSVP's event.
export async function renewGuestCode(token: string, handle: string): Promise<{ code: string; email: string; eventTitle: string; declined: boolean }> {
  const { event } = await openEventFor(token);
  const [row] = await db.select().from(eventGuestRsvps).where(eq(eventGuestRsvps.codeHandle, handle));
  if (!row || !row.codeHash || row.eventId !== event.id) throw new GuestRsvpError("That RSVP has expired — start again.");
  const wait = cooldownError(row.codeSentAt);
  if (wait) throw new GuestRsvpError(wait);
  const code = newCode();
  await db
    .update(eventGuestRsvps)
    .set({ codeHash: hashCode(code), codeExpiresAt: new Date(Date.now() + GUEST_CODE_MINUTES * 60_000), codeAttempts: 0, codeSentAt: new Date() })
    .where(eq(eventGuestRsvps.id, row.id));
  return { code, email: row.email, eventTitle: event.title, declined: row.pendingDeclined ?? row.declined };
}

// says nothing about being on the list: a replaced code looks the same as a used one
const spent = () => new GuestRsvpError("That code has already been used or replaced. Check your newest email, or RSVP again.", "spent");

// the RSVP waiting under this handle, if the code is its own. A wrong code is
// counted and comes back null rather than thrown, since throwing inside the
// transaction would roll the count back.
async function checkCode(tx: Tx, handle: string, code: string) {
  const [row] = await tx.select().from(eventGuestRsvps).where(eq(eventGuestRsvps.codeHandle, handle)).for("update");
  if (!row || !row.codeHash) throw spent();
  if (row.codeAttempts >= CODE_MAX_ATTEMPTS) throw new GuestRsvpError("Too many wrong codes — send yourself a new one.", "renewable");
  if (!row.codeExpiresAt || row.codeExpiresAt < new Date()) throw new GuestRsvpError("That code has expired — send yourself a new one.", "renewable");
  if (!timingSafeEqual(Buffer.from(hashCode(code.trim())), Buffer.from(row.codeHash))) {
    await tx.update(eventGuestRsvps).set({ codeAttempts: row.codeAttempts + 1 }).where(eq(eventGuestRsvps.id, row.id));
    return null;
  }
  return row;
}

const WRONG_CODE = "That code doesn't match — check the email and try again.";

// the answer a confirmed code would save: the one sent with it
const waitingAnswer = (row: typeof eventGuestRsvps.$inferSelect) =>
  row.pendingDeclined === null ? { declined: row.declined, message: row.message } : { declined: row.pendingDeclined, message: row.pendingMessage };

// what the emailed link would confirm, shown before anything is: anyone can
// type anyone's address into the form, so its owner sees the name, and any note
// going out under it, first. Uses nothing up, since mail scanners open links.
export async function peekGuestRsvp(token: string, handle: string, code: string): Promise<{ name: string; declined: boolean; message: string | null }> {
  const { event } = await openEventFor(token);
  const row = await db.transaction((tx) => checkCode(tx, handle, code));
  // a link's code isn't mistyped: a wrong one is an older email's
  if (!row || row.eventId !== event.id) throw spent();
  return { name: row.name, ...waitingAnswer(row) };
}

// the emailed code makes the answer count, and shows the guest's first name in
// the list of who's going, or of who isn't. Returns the RSVP's id, for the
// browser that proved the address to keep.
export async function confirmGuestRsvp(handle: string, code: string): Promise<string> {
  const confirmed = await db.transaction(async (tx) => {
    const row = await checkCode(tx, handle, code);
    if (!row) return null;
    await assertStillOpen(row.eventId, row.invitedBy);
    const { declined, message } = waitingAnswer(row);
    await tx
      .update(eventGuestRsvps)
      .set({
        confirmedAt: row.confirmedAt ?? new Date(),
        codeHash: null,
        codeHandle: null,
        codeExpiresAt: null,
        declined,
        message,
        pendingDeclined: null,
        pendingMessage: null,
      })
      .where(eq(eventGuestRsvps.id, row.id));
    // queued once per guest, so getting back in with a new code isn't news
    await settleAnswer(tx, row.id, declined);
    return row.id;
  });
  if (!confirmed) throw new GuestRsvpError(WRONG_CODE);
  return confirmed;
}

// changing a confirmed answer from the browser that holds its id, which needs
// no new code. The link must still be live and the event still open.
export async function setGuestAnswer(token: string, id: string, answer: GuestAnswer): Promise<void> {
  const values = cleanAnswer(answer);
  const { event } = await openEventFor(token);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(eventGuestRsvps).where(eq(eventGuestRsvps.id, id)).for("update");
    if (!row || row.eventId !== event.id || row.confirmedAt === null) throw new GuestRsvpError("That RSVP has expired — start again.");
    await tx.update(eventGuestRsvps).set(values).where(eq(eventGuestRsvps.id, id));
    await settleAnswer(tx, id, values.declined);
  });
}

// taking back an RSVP: whoever holds its id (the cookie set on confirming, and
// the links in their emails) may
export async function cancelGuestRsvp(id: string): Promise<void> {
  await db.delete(eventGuestRsvps).where(eq(eventGuestRsvps.id, id));
}

// this browser's confirmed RSVP to the event, from the ids it holds: the one
// confirmed here last (first in `ids`), where a shared device holds several
export async function findGuestRsvp(ids: string[], eventId: string): Promise<{ id: string; name: string; declined: boolean; message: string | null } | null> {
  if (ids.length === 0) return null;
  const rows = await db
    .select({ id: eventGuestRsvps.id, name: eventGuestRsvps.name, declined: eventGuestRsvps.declined, message: eventGuestRsvps.message })
    .from(eventGuestRsvps)
    .where(and(inArray(eventGuestRsvps.id, ids), eq(eventGuestRsvps.eventId, eventId), isNotNull(eventGuestRsvps.confirmedAt)));
  return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))[0] ?? null;
}

// the confirmed guests' first names, in the order they RSVPed
export async function confirmedGuestNames(eventId: string): Promise<string[]> {
  const rows = await db
    .select({ name: eventGuestRsvps.name, confirmedAt: eventGuestRsvps.confirmedAt })
    .from(eventGuestRsvps)
    .where(and(eq(eventGuestRsvps.eventId, eventId), eq(eventGuestRsvps.declined, false)))
    .orderBy(eventGuestRsvps.confirmedAt);
  return rows.flatMap((r) => (r.confirmedAt ? (r.name.split(/\s+/)[0] ?? r.name) : []));
}

// the confirmed RSVP with this id, if this browser holds it (its id is in `ids`,
// from the cookie): who's applying from it, and who invited them
export async function getVerifiedGuest(ids: string[], id: string): Promise<{ id: string; name: string; email: string; eventId: string; invitedBy: number | null } | null> {
  if (!ids.includes(id)) return null;
  const [row] = await db
    .select({ id: eventGuestRsvps.id, name: eventGuestRsvps.name, email: eventGuestRsvps.email, eventId: eventGuestRsvps.eventId, invitedBy: eventGuestRsvps.invitedBy })
    .from(eventGuestRsvps)
    .where(and(eq(eventGuestRsvps.id, id), isNotNull(eventGuestRsvps.confirmedAt)));
  return row ?? null;
}

// codes one connection may ask for in an hour, across every event: the RSVP
// form is public and a code goes to whatever address is typed
const CODES_PER_IP_PER_HOUR = 10;

/* Count a code request against the requester's hashed IP address, refusing it
   past the hour's allowance. The per-address and per-event limits in
   startGuestRsvp stop one inbox or one event being flooded; this stops one
   connection spreading requests across many of both. */
export async function takeCodeAllowance(ipHash: string, perHour = CODES_PER_IP_PER_HOUR): Promise<void> {
  await db.transaction(async (tx) => {
    // serialized per requester, so two at once can't both take the last one
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ipHash}))`);
    const [recent] = await tx
      .select({ n: count() })
      .from(guestCodeRequests)
      .where(and(eq(guestCodeRequests.ipHash, ipHash), gt(guestCodeRequests.createdAt, new Date(Date.now() - 3_600_000))));
    if ((recent?.n ?? 0) >= perHour) throw new GuestRsvpError("Too many codes have been asked for from this connection — try again in a little while.");
    await tx.insert(guestCodeRequests).values({ ipHash });
  });
}

// what the stop-emails page names: the event, and whether they've already stopped
export async function getGuestForStopPage(id: string): Promise<{ title: string; token: string | null; stopped: boolean } | null> {
  const [row] = await db
    .select({ title: events.title, emailsOffAt: eventGuestRsvps.emailsOffAt, token: eventShareLinks.token, eventId: events.id, isPublic: events.isPublic, cancelledAt: events.cancelledAt })
    .from(eventGuestRsvps)
    .innerJoin(events, eq(events.id, eventGuestRsvps.eventId))
    .leftJoin(eventShareLinks, and(eq(eventShareLinks.eventId, events.id), eq(eventShareLinks.memberId, eventGuestRsvps.invitedBy), isNull(eventShareLinks.revokedAt)))
    .where(and(eq(eventGuestRsvps.id, id), isNotNull(eventGuestRsvps.confirmedAt)));
  // an open event's own address is the way back to it
  return row ? { title: row.title, token: row.token ?? (row.isPublic && !row.cancelledAt ? row.eventId : null), stopped: row.emailsOffAt !== null } : null;
}

// an email's link: no more emails about this event, and none still waiting
export async function stopGuestEmails(id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(eventGuestRsvps).set({ emailsOffAt: new Date() }).where(eq(eventGuestRsvps.id, id));
    await tx.delete(guestNotifications).where(and(eq(guestNotifications.guestId, id), isNull(guestNotifications.sentAt)));
  });
}

// how long a guest's name and email are kept after their event
export const GUEST_RETENTION_DAYS = 30;

/* Delete what's no longer needed: a guest's details once their event is
   GUEST_RETENTION_DAYS past, an RSVP never confirmed (the code expires in
   half an hour) after a day, and request counts after a day. Run by the
   notification poller, once an hour. Returns how many guests went. */
export async function purgeGuestData(now: Date = new Date()): Promise<number> {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const cutoff = new Date(now.getTime() - GUEST_RETENTION_DAYS * 86_400_000);
  const cutoffDay = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;
  const old = await db
    .delete(eventGuestRsvps)
    .where(
      sql`${eventGuestRsvps.eventId} in (select ${events.id} from ${events} where ${events.date} < ${cutoffDay}) or (${eventGuestRsvps.confirmedAt} is null and ${eventGuestRsvps.createdAt} < ${dayAgo})`
    )
    .returning({ id: eventGuestRsvps.id });
  await db.delete(guestCodeRequests).where(lt(guestCodeRequests.createdAt, dayAgo));
  return old.length;
}
