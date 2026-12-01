import { beforeEach, describe, expect, it } from "vitest";
import { addDays, localDay } from "@/lib/recurrence.util";
import { DECLINE_MESSAGE_MAX, type EventDraft } from "@/lib/events.util";
import { cancelEvent, createEvent, declineEvent, getEvent, getEventsForMember, getVisibleEvent, setRsvp, updateEventDetails } from "./events";
import { getOrCreateShareToken, getSharedEvent } from "./event-shares";
import { confirmGuestRsvp, setGuestAnswer, startGuestRsvp } from "./guest-rsvps";
import { startMeeting } from "./meeting-sessions";
import { addCircle, addMember, ageGuestCode, eventNotices, giveRole, guestNoticeKinds, join, resetDb } from "./testing";

// the real clock, as the guest code windows are checked against it
const eventDay = addDays(localDay(), 10);

const draft = (over: Partial<EventDraft> = {}): EventDraft => ({
  title: "Block party",
  kind: "ordinary",
  circleId: "the903",
  date: eventDay,
  start: "14:00",
  end: "17:00",
  location: "The street",
  description: "Bring chairs",
  ...over,
});

const make = async (memberId = 1, over: Partial<EventDraft> = {}) => (await createEvent(memberId, draft(over))).events[0]!;

beforeEach(async () => {
  await resetDb();
  for (const id of [1, 2, 3, 4]) await addMember(id);
  await addCircle("city", { type: "other" });
  await addCircle("the903", { type: "neighborhood", parentId: "city" });
  await addCircle("council", { type: "circle", parentId: "the903" });
  await join("the903", 1, 2, 3, 4);
  await join("council", 1, 2);
});

const messageSeenBy = async (viewer: number, eventId: string) => (await getVisibleEvent(viewer, eventId))?.declines?.[0];

describe("saying you can't go", () => {
  it("replaces going, and going replaces it", async () => {
    const e = await make();
    await setRsvp(2, e.id, true);
    const declined = await declineEvent(2, e.id, "  Out of town  ");
    expect(declined.rsvps).toEqual([1]);
    expect(declined.declines).toEqual([{ memberId: 2, message: "Out of town" }]);
    const going = await setRsvp(2, e.id, true);
    expect(going.rsvps.sort()).toEqual([1, 2]);
    expect(going.declines).toBeUndefined();
  });

  it("can be changed, left without a note, and taken back", async () => {
    const e = await make();
    await declineEvent(2, e.id, "Out of town");
    expect((await declineEvent(2, e.id, "   ")).declines).toEqual([{ memberId: 2 }]);
    const cleared = await setRsvp(2, e.id, false);
    expect(cleared.declines).toBeUndefined();
    expect(cleared.rsvps).toEqual([1]);
  });

  it("refuses a note that's too long, and a member outside the audience", async () => {
    const e = await make(1, { circleId: "council" });
    await expect(declineEvent(2, e.id, "a".repeat(DECLINE_MESSAGE_MAX + 1))).rejects.toThrow(/under/);
    await expect(declineEvent(3, e.id)).rejects.toThrow(/doesn't exist/);
  });

  it("shows everyone who, and the note only to its author and a person host", async () => {
    const e = await make(1);
    await declineEvent(2, e.id, "Out of town");
    expect(await messageSeenBy(1, e.id)).toEqual({ memberId: 2, message: "Out of town" });
    expect(await messageSeenBy(2, e.id)).toEqual({ memberId: 2, message: "Out of town" });
    expect(await messageSeenBy(3, e.id)).toEqual({ memberId: 2 });
    expect((await getEventsForMember(3))[0]?.declines).toEqual([{ memberId: 2 }]);
    // read for no one in particular, there's no note at all
    expect((await getEvent(e.id))?.declines).toEqual([{ memberId: 2 }]);
  });

  it("shows the note to every member of a circle that holds it", async () => {
    // its role holder schedules it outright, with no consent asked
    await giveRole("council", "Secretary", 1);
    const meeting = await make(1, { circleId: "council", kind: "meeting", description: "", agenda: [{ title: "Hi", category: "report" }] });
    await declineEvent(1, meeting.id, "Working late");
    expect(await messageSeenBy(2, meeting.id)).toEqual({ memberId: 1, message: "Working late" });
  });

  it("leaves them out of change notices, and doesn't keep an event from being deleted", async () => {
    const e = await make(1);
    await declineEvent(2, e.id, "Out of town");
    await updateEventDetails(1, e.id, { title: e.title, date: e.date, start: "15:00", end: e.end, location: e.location, description: e.description, roles: [], reminders: [] });
    expect(await eventNotices(e.id, "updated")).toEqual([]);
    expect((await getEvent(e.id))?.declines).toEqual([{ memberId: 2 }]);
    expect((await cancelEvent(1, e.id)).deletedIds).toEqual([e.id]);
  });

  it("is replaced by being at the meeting", async () => {
    await giveRole("council", "Secretary", 1);
    const meeting = await make(1, { circleId: "council", kind: "meeting", description: "", agenda: [{ title: "Hi", category: "report" }] });
    await declineEvent(2, meeting.id, "Working late");
    await startMeeting(2, meeting.id, new Date(`${eventDay}T15:00:00`));
    const after = await getEvent(meeting.id);
    expect(after?.rsvps).toContain(2);
    expect(after?.declines).toBeUndefined();
  });
});

describe("a guest who can't go", () => {
  async function declinedGuest() {
    const e = await make(1);
    const token = await getOrCreateShareToken(1, e.id);
    const { id, code } = await startGuestRsvp(token, "Ona Park", "ona@example.test", { declined: true, message: "Away that week" });
    await confirmGuestRsvp(id, code);
    return { e, token, id };
  }

  it("is listed for members, with the note only for the host, and not on the public page", async () => {
    const { e, token } = await declinedGuest();
    expect((await getVisibleEvent(1, e.id))?.guestDeclines).toEqual([{ name: "Ona", message: "Away that week" }]);
    expect((await getVisibleEvent(3, e.id))?.guestDeclines).toEqual([{ name: "Ona" }]);
    expect((await getVisibleEvent(1, e.id))?.guests).toBeUndefined();
    expect((await getSharedEvent(token))?.going).toEqual(["Member 1"]);
  });

  it("is owed no email until they're going, and doesn't keep an event from being deleted", async () => {
    const { e, token, id } = await declinedGuest();
    expect(await guestNoticeKinds(id)).toEqual([]);
    await setGuestAnswer(token, id, { declined: false });
    expect(await guestNoticeKinds(id)).toEqual(["confirmed"]);
    await setGuestAnswer(token, id, { declined: true });
    expect(await guestNoticeKinds(id)).toEqual([]);
    expect((await cancelEvent(1, e.id)).deletedIds).toEqual([e.id]);
  });

  it("keeps their answer until a new code is entered", async () => {
    const { e, token, id } = await declinedGuest();
    await ageGuestCode("event_guest_rsvps", id, "cooldown-over");
    const again = await startGuestRsvp(token, "Someone else", "ona@example.test");
    expect((await getEvent(e.id))?.guestDeclines).toHaveLength(1);
    await confirmGuestRsvp(again.id, again.code);
    expect((await getEvent(e.id))?.guests).toEqual(["Ona"]);
  });
});
