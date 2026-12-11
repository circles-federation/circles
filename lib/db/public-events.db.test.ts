import { beforeEach, describe, expect, it } from "vitest";
import { addDays, localDay } from "@/lib/recurrence.util";
import type { EventDetails, EventDraft } from "@/lib/events.util";
import { cancelEvent, createEvent, getEvent, getEventsForMember, setRsvp, updateEventDetails } from "./events";
import { getProposalsForMember, respondToProposal } from "./proposals";
import { getSharedEvent } from "./event-shares";
import { confirmGuestRsvp, confirmRememberedGuest, getGuestForStopPage, rememberedGuest, startGuestRsvp } from "./guest-rsvps";
import { getPublicEvents } from "./public-events";
import { addCircle, addMember, ageGuestCode, guestRsvpId, join, resetDb } from "./testing";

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
  public: true,
  ...over,
});

const make = async (over: Partial<EventDraft> = {}, memberId = 1) => (await createEvent(memberId, draft(over))).events[0]!;

const details = (e: { title: string; date: string; start: string; end: string; location: string; description: string }, over: Partial<EventDetails> = {}): EventDetails => ({
  title: e.title,
  date: e.date,
  start: e.start,
  end: e.end,
  location: e.location,
  description: e.description,
  roles: [],
  reminders: [24],
  ...over,
});

beforeEach(async () => {
  await resetDb();
  for (const id of [1, 2, 3]) await addMember(id);
  await addCircle("city", { type: "other", name: "Providence" });
  await addCircle("the903", { type: "neighborhood", parentId: "city", name: "The 903" });
  await addCircle("club", { type: "group", parentId: "city", name: "Book Club" });
  await addCircle("council", { type: "circle", parentId: "the903", name: "Council" });
  await join("the903", 1, 2);
  await join("club", 1);
  await join("council", 1, 2);
});

describe("opening an event to the public", () => {
  it("is for events shown to a neighborhood or the city, never a circle, a group or a meeting", async () => {
    expect((await make()).public).toBe(true);
    expect((await make({ circleId: "city" })).public).toBe(true);
    await expect(createEvent(1, draft({ circleId: "council" }))).rejects.toThrow(/neighborhood or the city/);
    await expect(createEvent(1, draft({ circleId: "club" }))).rejects.toThrow(/neighborhood or the city/);
    await expect(createEvent(1, draft({ circleId: "council", kind: "meeting", description: "", agenda: [{ title: "Hi", category: "report" }] }))).rejects.toThrow(/meeting/);
  });

  it("is off unless asked for", async () => {
    const e = await make({ public: false });
    expect(e.public).toBeUndefined();
    expect(await getSharedEvent(e.id)).toBeNull();
  });

  it("can be changed by whoever edits the event", async () => {
    const e = await make({ public: false });
    expect((await updateEventDetails(1, e.id, details(e, { public: true })))[0]!.public).toBe(true);
    expect(await getSharedEvent(e.id)).not.toBeNull();
    expect((await updateEventDetails(1, e.id, details(e, { public: false })))[0]!.public).toBeUndefined();
    expect(await getSharedEvent(e.id)).toBeNull();
  });

  it("is part of a circle-hosted event's proposal, and shows only once it's consented to", async () => {
    const { events: [e], proposalId } = await createEvent(1, draft({ hostCircleId: "council" }));
    expect(proposalId).toBeTruthy();
    expect(e!.proposed).toBe(true);
    expect((await getPublicEvents("the903"))!.events).toEqual([]);
    expect(await getSharedEvent(e!.id)).toBeNull();
  });

  it("applies to every date of a repeating event", async () => {
    const { events: dates } = await createEvent(1, draft({ repeat: { frequency: "weekly" } }));
    expect(dates.length).toBeGreaterThan(1);
    expect(dates.every((d) => d.public)).toBe(true);
    expect((await getPublicEvents("the903"))!.events).toHaveLength(dates.length);
  });
});

describe("what can't be opened to the public", () => {
  it("is an event with roles", async () => {
    await expect(make({ roles: [{ label: "Shift lead", min: 1 }] })).rejects.toThrow(/roles/);
  });

  it("is a date of a hosted series that was taken off, even by editing an earlier one", async () => {
    const e = await make({ hostCircleId: "council", repeat: { frequency: "weekly" } });
    const [proposal] = await getProposalsForMember(2);
    await respondToProposal(2, proposal!.id, "like");
    const seriesDates = async () => (await getEventsForMember(1)).filter((x) => x.title === e.title).sort((a, b) => a.date.localeCompare(b.date));
    const [, second, third] = await seriesDates();
    await updateEventDetails(1, third!.id, details(third!, { public: false }), "upcoming");
    await updateEventDetails(1, second!.id, details(second!, { public: true }), "upcoming");
    expect((await seriesDates()).map((d) => !!d.public).slice(0, 3)).toEqual([true, true, false]);
  });
});

describe("a neighborhood's public events page", () => {
  it("lists only upcoming, decided, uncancelled, public events, soonest first, with no member in them", async () => {
    const later = await make({ title: "Later", date: addDays(eventDay, 3) });
    const sooner = await make({ title: "Sooner" });
    await make({ title: "Members only", public: false });
    await make({ title: "City thing", circleId: "city" });
    const cancelled = await make({ title: "Called off" });
    await setRsvp(2, cancelled.id, true);
    await cancelEvent(1, cancelled.id);

    const list = (await getPublicEvents("the903"))!;
    expect(list).toMatchObject({ circleId: "the903", circleName: "The 903", isCity: false });
    expect(list.events.map((e) => e.title)).toEqual(["Sooner", "Later"]);
    expect(list.events[0]).toEqual({
      id: sooner.id,
      title: "Sooner",
      date: eventDay,
      start: "14:00",
      end: "17:00",
      location: "The street",
      hostName: "Member 1",
      hostCircleName: null,
      going: 1,
    });
    expect(JSON.stringify(list)).not.toMatch(/memberId|organizerId|email/);
    expect(later.id).not.toBe(sooner.id);

    const city = (await getPublicEvents("city"))!;
    expect(city.isCity).toBe(true);
    expect(city.events.map((e) => e.title)).toEqual(["City thing"]);
  });

  it("is not there for a circle, a private group, an archived circle or one that doesn't exist", async () => {
    expect(await getPublicEvents("council")).toBeNull();
    expect(await getPublicEvents("club")).toBeNull();
    expect(await getPublicEvents("nowhere")).toBeNull();
  });

  it("is empty, not missing, for a neighborhood with nothing open", async () => {
    expect((await getPublicEvents("the903"))!.events).toEqual([]);
  });
});

describe("a guest RSVPing to an open event", () => {
  it("opens by the event's own id, and by nothing else for an event that isn't open", async () => {
    const open = await make();
    const closed = await make({ public: false });
    expect(await getSharedEvent(open.id)).toMatchObject({ title: "Block party", sharedBy: null, openCircleId: "the903", hostName: "Member 1" });
    expect(await getSharedEvent(closed.id)).toBeNull();
    await expect(startGuestRsvp(closed.id, "Ona Park", "ona@example.test")).rejects.toThrow(/doesn't lead to an event/);
  });

  it("confirms with an emailed code, shows a first name, and has no inviter", async () => {
    const e = await make();
    const started = await startGuestRsvp(e.id, "Ona Park", "ona@example.test");
    const id = await guestRsvpId(started.handle);
    await confirmGuestRsvp(started.handle, started.code);
    expect((await getSharedEvent(e.id))?.going).toContain("Ona");
    expect((await getEvent(e.id))?.guests).toEqual(["Ona"]);
    expect(await getGuestForStopPage(id)).toMatchObject({ token: e.id, stopped: false });
    expect((await getPublicEvents("the903"))!.events[0]!.going).toBe(2);
  });

  it("refuses a member's address, unless they're signed in as that member and can't see the event", async () => {
    const e = await make();
    await expect(startGuestRsvp(e.id, "Cy", "m3@example.test")).rejects.toThrow(/belongs to a Circles member/);
    // someone else's session doesn't unlock it
    await expect(startGuestRsvp(e.id, "Cy", "m3@example.test", undefined, 2)).rejects.toThrow(/belongs to a Circles member/);
    // a member who can see the event RSVPs as a member, not a guest
    await expect(startGuestRsvp(e.id, "Mo", "m2@example.test", undefined, 2)).rejects.toThrow(/belongs to a Circles member/);
    const started = await startGuestRsvp(e.id, "Cy", "M3@example.test", undefined, 3);
    await confirmGuestRsvp(started.handle, started.code);
    expect((await getEvent(e.id))?.guests).toEqual(["Cy"]);
  });

  it("closes the public address of a cancelled event, and its emails stop pointing at it", async () => {
    const e = await make();
    const started = await startGuestRsvp(e.id, "Ona Park", "ona@example.test");
    const id = await guestRsvpId(started.handle);
    await confirmGuestRsvp(started.handle, started.code);
    await cancelEvent(1, e.id);
    expect(await getSharedEvent(e.id)).toBeNull();
    expect((await getGuestForStopPage(id))?.token).toBeNull();
  });

  it("lets a browser that confirmed an address RSVP to another event without a new code", async () => {
    const first = await make({ title: "Block party" });
    const second = await make({ title: "Cleanup" });
    const started = await startGuestRsvp(first.id, "Ona Park", "ona@example.test");
    const proof = await guestRsvpId(started.handle);
    await confirmGuestRsvp(started.handle, started.code);
    const going = { declined: false };

    expect(await rememberedGuest([proof])).toEqual({ name: "Ona Park", email: "ona@example.test" });
    // no proof, a proof of another address, or a member's address: a code is needed
    expect(await confirmRememberedGuest(second.id, "Ona Park", "ona@example.test", going, [])).toBeNull();
    expect(await confirmRememberedGuest(second.id, "Ona Park", "ona@example.test", going, ["not-an-id"])).toBeNull();
    expect(await confirmRememberedGuest(second.id, "Sam", "sam@example.test", going, [proof])).toBeNull();
    expect(await confirmRememberedGuest(second.id, "Cy", "m3@example.test", going, [proof])).toBeNull();
    expect((await getEvent(second.id))?.guests ?? []).toEqual([]);

    const id = await confirmRememberedGuest(second.id, "Ona Park", "ONA@example.test", going, [proof]);
    expect(id).toBeTruthy();
    expect((await getEvent(second.id))?.guests).toEqual(["Ona"]);
    // asking again changes the answer rather than adding a second RSVP
    await confirmRememberedGuest(second.id, "Ona Park", "ona@example.test", { declined: true }, [proof]);
    expect((await getEvent(second.id))?.guests ?? []).toEqual([]);
  });

  it("takes the name from whoever confirms, not from whoever started an RSVP for their address", async () => {
    const first = await make({ title: "Block party" });
    const second = await make({ title: "Cleanup" });
    const started = await startGuestRsvp(first.id, "Ona Park", "ona@example.test");
    const proof = await guestRsvpId(started.handle);
    await confirmGuestRsvp(started.handle, started.code);
    await ageGuestCode("event_guest_rsvps", proof, "cooldown-over");
    await startGuestRsvp(second.id, "Rude Name", "ona@example.test");
    await confirmRememberedGuest(second.id, "Ona Park", "ona@example.test", { declined: false }, [proof]);
    expect((await getEvent(second.id))?.guests).toEqual(["Ona"]);
  });

  it("takes no code once the event is off the public page", async () => {
    const e = await make();
    const started = await startGuestRsvp(e.id, "Ona Park", "ona@example.test");
    await updateEventDetails(1, e.id, details(e, { public: false }));
    await expect(confirmGuestRsvp(started.handle, started.code)).rejects.toThrow(/doesn't lead to an event/);
    expect((await getEvent(e.id))?.guests ?? []).toEqual([]);
  });

  it("stops at once when the event is taken off the public page; the guest stays on the list", async () => {
    const e = await make();
    const started = await startGuestRsvp(e.id, "Ona Park", "ona@example.test");
    await confirmGuestRsvp(started.handle, started.code);
    await updateEventDetails(1, e.id, details(e, { public: false }));
    expect(await getSharedEvent(e.id)).toBeNull();
    await expect(startGuestRsvp(e.id, "Sam", "sam@example.test")).rejects.toThrow(/doesn't lead to an event/);
    expect((await getEvent(e.id))?.guests).toEqual(["Ona"]);
  });
});
