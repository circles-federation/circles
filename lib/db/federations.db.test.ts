import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_WINDOW_MS } from "@/lib/proposals.util";
import type { NewFederationInput } from "@/lib/federation.util";
import { getCircleById, getCirclesForMember, leaveCircle } from "./circles";
import { sendChatMessage } from "./chat";
import { createEvent } from "./events";
import { createInvitation } from "./invitations";
import { claimProposalNotifications } from "./notifications";
import {
  closeDueProposals,
  createProposal,
  getProposalsForMember,
  proposeChatRemoval,
  proposeFederation,
  respondToProposal,
  withdrawProposal,
} from "./proposals";
import { addCircle, addMember, archiveCircle, circleArchived, join, leave, moveCircle, setFeatures, giveRole, proposalNotices, resetDb, roleHolder, seatIn, setRoles } from "./testing";

const NOW = new Date("2026-11-05T12:00:00-05:00");
const later = (ms: number) => vi.setSystemTime(new Date(NOW.getTime() + ms));

beforeEach(async () => {
  // only the clock's date: the pg driver needs real timers
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetDb();
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) await addMember(id);
  await addCircle("city", { type: "other" });
  await addCircle("the903", { type: "neighborhood", parentId: "city", name: "The 903" });
  await addCircle("bikes", { type: "cooperative", parentId: "the903", name: "Bikes" });
  await join("bikes", 1, 2);
  await addCircle("grocery", { type: "cooperative", parentId: "the903", name: "Grocery" });
  await join("grocery", 3, 4);
  await addCircle("tools", { type: "collective", parentId: "city", name: "Tools" });
  await join("tools", 5);
  await addCircle("council", { type: "circle", parentId: "the903", name: "Council" });
  await join("council", 6);
});

afterEach(() => vi.useRealTimers());

const input = (over: Partial<NewFederationInput> = {}): NewFederationInput => ({
  name: "Co-op Alliance",
  tagline: "",
  parentId: "city",
  circleId: "bikes",
  joinIds: ["grocery"],
  ...over,
});

const seenBy = async (memberId: number) => (await getProposalsForMember(memberId)).map((p) => p.id);

// proposed by 1, and the first circle's other member consents, which releases the second circle
async function released(over: Partial<NewFederationInput> = {}) {
  const { id } = await proposeFederation(1, input(over));
  await respondToProposal(2, id, "like");
  return id;
}

describe("proposing a federation", () => {
  it("opens it for the proposer's circle alone, and tells only them", async () => {
    const p = await proposeFederation(1, input());
    expect(p.kind).toBe("coordinating_circle");
    expect(p.status).toBe("open");
    expect(p.circleId).toBe("bikes");
    expect(p.changes).toEqual({ type: "federation", name: "Co-op Alliance", tagline: "", parentId: "city" });
    expect(p.responses.map((r) => [r.memberId, r.response])).toEqual([[1, "like"]]);
    expect(new Date(p.closesAt).getTime() - NOW.getTime()).toBe(PROPOSAL_WINDOW_MS);
    expect(p.lines.map((l) => l.label)).toContain("Circles");
    expect(await proposalNotices(p.id, "opened")).toEqual([2]);
    expect(p.deciders?.map((d) => [d.circleId, d.stage, !!d.releasedAt])).toEqual([["bikes", 1, true], ["grocery", 2, false]]);
  });

  it("keeps it from the other circles until the first has consented", async () => {
    const p = await proposeFederation(1, input());
    expect(await seenBy(1)).toEqual([p.id]);
    expect(await seenBy(2)).toEqual([p.id]);
    expect(await seenBy(3)).toEqual([]);
    expect(await seenBy(4)).toEqual([]);
    await expect(respondToProposal(3, p.id, "like")).rejects.toThrow(/doesn't exist/);
    await expect(respondToProposal(3, p.id, "object", "No")).rejects.toThrow(/doesn't exist/);
  });

  it("refuses what the form would, and a circle already in a proposed federation", async () => {
    await expect(proposeFederation(3, input())).rejects.toThrow(/a circle you're in/);
    await expect(proposeFederation(1, input({ joinIds: [] }))).rejects.toThrow(/at least one other/);
    await expect(proposeFederation(1, input({ joinIds: ["council"] }))).rejects.toThrow(/only collectives and co-ops/);
    await expect(proposeFederation(1, input({ parentId: "council" }))).rejects.toThrow(/where the federation sits/);
    await proposeFederation(1, input());
    await expect(proposeFederation(5, input({ circleId: "tools", joinIds: ["grocery"] }))).rejects.toThrow(/already part of a proposed federation/);
  });

  it("releases the others at once when its own circle is just the proposer", async () => {
    await addCircle("solo", { type: "cooperative", parentId: "city", name: "Solo" });
    await join("solo", 7);
    const p = await proposeFederation(7, input({ circleId: "solo", joinIds: ["grocery"] }));
    expect(p.deciders?.map((d) => !!d.passedAt)).toEqual([true, false]);
    expect(p.deciders?.[1]?.releasedAt).toBeDefined();
    expect(await seenBy(3)).toEqual([p.id]);
    expect(await proposalNotices(p.id, "opened")).toEqual([3, 4]);
  });
});

describe("a federation with no one left to ask", () => {
  it("forms at once when the proposer is the only member of every circle", async () => {
    for (const id of ["solo", "other-solo"]) {
      await addCircle(id, { type: "cooperative", parentId: "city", name: id });
      await join(id, 7);
    }
    const p = await proposeFederation(7, input({ circleId: "solo", joinIds: ["other-solo"] }));
    expect(p.status).toBe("passed");
    expect((await getCircleById("other-solo"))?.parentId).toBe(p.subjectCircleId);
  });

  it("forms as soon as the first circle passes, when everyone asked next has already answered", async () => {
    await addCircle("same", { type: "cooperative", parentId: "city", name: "Same" });
    await join("same", 1, 2);
    const { id } = await proposeFederation(1, input({ joinIds: ["same"] }));
    const { proposal } = await respondToProposal(2, id, "like");
    expect(proposal.status).toBe("passed");
  });
});

describe("a circle that can't choose a delegate", () => {
  it("can't be proposed with Roles switched off", async () => {
    await setFeatures("grocery", ["wiki"]);
    await expect(proposeFederation(1, input())).rejects.toThrow(/roles are switched off/);
  });

  it("lapses the proposal if it switches them off before it forms", async () => {
    const id = await released();
    await respondToProposal(3, id, "like");
    await setFeatures("grocery", ["wiki"]);
    const { proposal } = await respondToProposal(4, id, "like");
    expect(proposal.status).toBe("withdrawn");
    expect(proposal.lapsed).toBe(true);
  });
});

describe("a Delegate held before joining", () => {
  it("is dropped, so the circle chooses one as the others do", async () => {
    await giveRole("grocery", "Delegate", 4);
    const id = await released();
    await respondToProposal(3, id, "like");
    const { proposal } = await respondToProposal(4, id, "like");
    expect(await roleHolder("grocery", "Delegate")).toBeUndefined();
    await expect(createProposal(3, "grocery", { roles: [{ label: "Secretary", memberId: 3 }] })).resolves.toBeDefined();
    expect((await getCircleById(proposal.subjectCircleId!))?.members).toEqual([]);
  });
});

describe("the first circle", () => {
  it("releases the rest when all its members consent, and asks them for three days", async () => {
    const { id } = await proposeFederation(1, input());
    later(60 * 60 * 1000);
    const { proposal } = await respondToProposal(2, id, "accept");
    expect(proposal.status).toBe("open");
    expect(proposal.deciders?.[0]?.passedAt).toBeDefined();
    expect(proposal.deciders?.[1]?.releasedAt).toBeDefined();
    expect(new Date(proposal.closesAt).getTime() - Date.now()).toBe(PROPOSAL_WINDOW_MS);
    expect(await seenBy(3)).toEqual([id]);
    expect(await proposalNotices(id, "opened")).toEqual([2, 3, 4]);
  });

  it("ends it, for everyone told so far, when a member objects", async () => {
    const { id } = await proposeFederation(1, input());
    const { proposal } = await respondToProposal(2, id, "object", "Not yet");
    expect(proposal.status).toBe("objected");
    expect(await proposalNotices(id, "objected")).toEqual([1]);
    expect(await seenBy(3)).toEqual([]);
    expect((await getCircleById("bikes"))?.parentId).toBe("the903");
  });

  it("passes at its deadline with no objection, silence being consent", async () => {
    const { id } = await proposeFederation(1, input());
    later(PROPOSAL_WINDOW_MS + 1000);
    expect(await closeDueProposals()).toEqual([]);
    const p = (await getProposalsForMember(3)).find((x) => x.id === id);
    expect(p?.status).toBe("open");
    expect(p?.deciders?.[1]?.releasedAt).toBeDefined();
    expect(new Date(p!.closesAt).getTime() - Date.now()).toBe(PROPOSAL_WINDOW_MS);
  });
});

// 3 and 4 consent for Grocery, which forms it
async function allConsent(id: string) {
  await respondToProposal(3, id, "like");
  return (await respondToProposal(4, id, "like")).proposal;
}

describe("the other circles", () => {
  it("each pass once all their members have consented", async () => {
    const id = await released();
    const first = await respondToProposal(3, id, "like");
    expect(first.proposal.status).toBe("open");
    const last = await respondToProposal(4, id, "accept");
    expect(last.proposal.status).toBe("passed");
  });

  it("form the federation where the proposer chose, with no members until delegates are chosen", async () => {
    const id = await released();
    const proposal = await allConsent(id);
    const fedId = proposal.subjectCircleId!;
    const fed = await getCircleById(fedId);
    expect(fed?.type).toBe("federation");
    expect(fed?.name).toBe("Co-op Alliance");
    expect(fed?.parentId).toBe("city");
    expect(fed?.members).toEqual([]);
    expect(await circleArchived(fedId)).toBe(false);
    expect((await getCirclesForMember(8)).some((c) => c.id === fedId)).toBe(true);
    expect((await getCircleById("bikes"))?.parentId).toBe(fedId);
    expect((await getCircleById("grocery"))?.parentId).toBe(fedId);
    expect(await proposalNotices(id, "passed")).toEqual([1, 2, 3]);
  });

  it("can be placed in a neighborhood", async () => {
    const proposal = await allConsent(await released({ parentId: "the903" }));
    expect((await getCircleById(proposal.subjectCircleId!))?.parentId).toBe("the903");
  });

  it("can join from across the city, whatever neighborhood they were in", async () => {
    const id = await released({ joinIds: ["grocery", "tools"] });
    await allConsent(id);
    const { proposal } = await respondToProposal(5, id, "like");
    expect(proposal.status).toBe("passed");
    for (const c of ["bikes", "grocery", "tools"]) expect((await getCircleById(c))?.parentId).toBe(proposal.subjectCircleId);
  });

  it("see it only once released, with the rest of the answers", async () => {
    const id = await released();
    const p = (await getProposalsForMember(4)).find((x) => x.id === id);
    expect(p?.deciders?.map((d) => d.circleId)).toEqual(["bikes", "grocery"]);
    expect(await seenBy(5)).toEqual([]);
  });

  it("end it with an objection, telling everyone who has seen it", async () => {
    const id = await released();
    const { proposal } = await respondToProposal(4, id, "object", "We're not ready");
    expect(proposal.status).toBe("objected");
    expect(await proposalNotices(id, "objected")).toEqual([1, 2, 3]);
    expect((await getCircleById("grocery"))?.parentId).toBe("the903");
  });

  it("pass at their deadline with no objection", async () => {
    const id = await released();
    later(PROPOSAL_WINDOW_MS + 1000);
    expect(await closeDueProposals()).toEqual([id]);
    const fed = (await getCirclesForMember(1)).find((c) => c.type === "federation");
    expect(fed?.parentId).toBe("city");
  });
});

describe("a federation that can't go ahead", () => {
  it("lapses when a circle is archived before it's released, telling those asked so far", async () => {
    const { id } = await proposeFederation(1, input());
    await archiveCircle("grocery");
    await respondToProposal(2, id, "like");
    const p = (await getProposalsForMember(1)).find((x) => x.id === id);
    expect(p?.status).toBe("withdrawn");
    expect(p?.lapsed).toBe(true);
    expect(await seenBy(3)).toEqual([]);
    // no one is asked to answer what's closed, so its unsent notices go
    expect(await proposalNotices(id, "opened")).toEqual([]);
    // but whoever's answer ended it, who sees it there and then
    expect(await proposalNotices(id, "lapsed")).toEqual([1]);
  });

  it("tells every circle asked when it lapses at its deadline, in their own circle's name", async () => {
    const id = await released();
    await addCircle("other", { type: "federation", parentId: "city", name: "Other" });
    await moveCircle("grocery", "other");
    later(PROPOSAL_WINDOW_MS + 1000);
    expect(await closeDueProposals()).toEqual([]);
    expect(await proposalNotices(id, "lapsed")).toEqual([1, 2, 3, 4]);
    const claimed = await claimProposalNotifications(50, "email");
    expect(claimed.find((n) => n.notice === "lapsed" && n.memberId === 3)).toMatchObject({ circleName: "Grocery" });
  });

  it("lapses when a circle has joined another federation by the time it would pass", async () => {
    const id = await released();
    await respondToProposal(3, id, "like");
    await addCircle("other", { type: "federation", parentId: "city", name: "Other" });
    await moveCircle("grocery", "other");
    const { proposal } = await respondToProposal(4, id, "like");
    expect(proposal.status).toBe("withdrawn");
    expect(proposal.lapsed).toBe(true);
    expect((await getCircleById("bikes"))?.parentId).toBe("the903");
  });
});

describe("withdrawing", () => {
  it("is the proposer's alone, and drops the notices not yet sent", async () => {
    const { id } = await proposeFederation(1, input());
    await expect(withdrawProposal(2, id)).rejects.toThrow(/Only whoever proposed/);
    const p = await withdrawProposal(1, id);
    expect(p.status).toBe("withdrawn");
    expect(await proposalNotices(id, "opened")).toEqual([]);
  });

  it("works after the others have been released too", async () => {
    const id = await released();
    expect((await withdrawProposal(1, id)).status).toBe("withdrawn");
    await expect(respondToProposal(3, id, "like")).rejects.toThrow(/already been decided/);
    expect((await getCircleById("bikes"))?.parentId).toBe("the903");
  });

  it("frees the circles to be proposed again", async () => {
    const { id } = await proposeFederation(1, input());
    await withdrawProposal(1, id);
    await expect(proposeFederation(1, input())).resolves.toMatchObject({ status: "open" });
  });
});

// the Alliance of Bikes and Grocery (and any others asked), formed, with no delegates yet
async function formed(over: Partial<NewFederationInput> = {}): Promise<string> {
  const id = await released(over);
  let proposal = await allConsent(id);
  if (over.joinIds?.includes("tools")) proposal = (await respondToProposal(5, id, "like")).proposal;
  return proposal.subjectCircleId!;
}

// a circle's delegate chosen, as a passed Roles proposal writes it
const delegate = (circleId: string, memberId: number) => setRoles(circleId, [{ label: "Delegate", memberId }]);

// the same Alliance, with 2 sent by Bikes and 3 by Grocery
async function seated(): Promise<string> {
  const fedId = await formed();
  await delegate("bikes", 2);
  await delegate("grocery", 3);
  return fedId;
}

const gathering = (over: Partial<Parameters<typeof createEvent>[1]>) => ({
  title: "Gathering",
  kind: "ordinary" as const,
  circleId: "city",
  date: "2099-01-01",
  start: "10:00",
  end: "11:00",
  location: "Hall",
  description: "",
  ...over,
});

describe("inside a federation", () => {
  it("shows each circle's Delegate to everyone, and the federation none of its own", async () => {
    const fedId = await seated();
    const found = (c: { roles?: { label: string; builtin: boolean; memberId: number | null }[] } | null | undefined) => c?.roles?.find((r) => r.label === "Delegate");
    expect(found(await getCircleById("grocery"))).toEqual({ label: "Delegate", builtin: true, memberId: 3 });
    const all = await getCirclesForMember(8);
    expect(found(all.find((c) => c.id === "bikes"))?.memberId).toBe(2);
    expect(found(all.find((c) => c.id === fedId))).toBeUndefined();
    // a circle not in one still has none, whatever its type
    expect(found(all.find((c) => c.id === "tools"))).toBeUndefined();
  });

  it("starts each Delegate empty, and seats whoever is chosen by consent", async () => {
    const fedId = await formed();
    const { proposal } = await createProposal(3, "grocery", { roles: [{ label: "Delegate", memberId: 4 }] });
    expect(proposal.lines.map((l) => [l.label, l.after])).toEqual([["Delegate", "Member 4"]]);
    await respondToProposal(4, proposal.id, "like");
    expect(await roleHolder("grocery", "Delegate")).toBe(4);
    expect(await seatIn(fedId, 4)).toBe("grocery");
  });

  it("lets a circle change its other roles before it has chosen one", async () => {
    await formed();
    await expect(createProposal(3, "grocery", { roles: [{ label: "Secretary", memberId: 3 }] })).resolves.toMatchObject({ proposal: { status: "open" } });
  });

  it("changes a delegate, moving their seat, but never leaves the role empty", async () => {
    const fedId = await seated();
    await expect(createProposal(3, "grocery", { roles: [{ label: "Delegate", memberId: null }] })).rejects.toThrow(/not left unassigned/);
    await expect(createProposal(3, "grocery", { roles: [{ label: "Secretary", memberId: 3 }] })).rejects.toThrow(/not left unassigned/);
    await delegate("grocery", 4);
    expect(await seatIn(fedId, 4)).toBe("grocery");
    expect(await seatIn(fedId, 3)).toBeUndefined();
    // the old delegate can now leave
    await leaveCircle(3, "grocery");
  });

  it("keeps the delegate it has if the one agreed has left by the time it passes", async () => {
    const fedId = await seated();
    const { proposal } = await createProposal(3, "grocery", { roles: [{ label: "Delegate", memberId: 4 }] });
    await join("grocery", 7);
    await leaveCircle(4, "grocery");
    await respondToProposal(7, proposal.id, "like");
    expect(await roleHolder("grocery", "Delegate")).toBe(3);
    expect(await seatIn(fedId, 3)).toBe("grocery");
  });

  it("keeps a delegate seated who was only in their circle to speak for one inside it", async () => {
    const fedId = await seated();
    await addCircle("crew", { type: "circle", parentId: "bikes", name: "Crew" });
    await join("crew", 7, 8);
    await delegate("crew", 7);
    await delegate("bikes", 7);
    await delegate("crew", 8);
    expect(await seatIn("bikes", 7)).toBeNull();
    expect(await roleHolder("bikes", "Delegate")).toBe(7);
    expect(await seatIn(fedId, 7)).toBe("bikes");
  });

  it("doesn't take invitations, its members being its circles' delegates", async () => {
    const fedId = await seated();
    await expect(createInvitation(2, fedId, 8)).rejects.toThrow(/delegates, so it doesn't take invitations/);
  });

  it("keeps a circle's delegate from leaving until its members choose another", async () => {
    await seated();
    await expect(leaveCircle(3, "grocery")).rejects.toThrow(/Choose another delegate before you leave/);
    expect(await seatIn("grocery", 3)).toBeNull();
    // anyone else can
    await leaveCircle(4, "grocery");
    expect(await roleHolder("grocery", "Delegate")).toBe(3);
  });

  it("lets a delegate leave a circle once they're its only member, which archives it and sends no one up", async () => {
    const fedId = await seated();
    await leaveCircle(4, "grocery");
    await leaveCircle(3, "grocery");
    expect(await circleArchived("grocery")).toBe(true);
    expect(await seatIn(fedId, 3)).toBeUndefined();
    expect(await seatIn(fedId, 2)).toBe("bikes");
  });

  it("stays while any circle is in it, even with no members, and goes with the last", async () => {
    const fedId = await formed();
    await delegate("grocery", 3);
    await leaveCircle(4, "grocery");
    await leaveCircle(3, "grocery");
    expect((await getCircleById(fedId))?.members).toEqual([]);
    expect(await circleArchived(fedId)).toBe(false);
    // the last one never chose a delegate
    await leaveCircle(2, "bikes");
    await leaveCircle(1, "bikes");
    expect(await circleArchived(fedId)).toBe(true);
  });

  it("can't propose changing what a circle is or where it sits", async () => {
    await seated();
    await expect(createProposal(3, "grocery", { parentId: "the903" })).rejects.toThrow(/stays there/);
    await expect(createProposal(3, "grocery", { type: "collective" })).rejects.toThrow(/stays the kind of circle/);
    // renaming is fine
    await expect(createProposal(3, "grocery", { name: "Grocery Co-op" })).resolves.toMatchObject({ proposal: { status: "open" } });
  });

  it("can't be turned into another kind of circle, itself", async () => {
    const fedId = await seated();
    await expect(createProposal(2, fedId, { type: "circle" })).rejects.toThrow(/can't become another kind of circle/);
  });
});

describe("a federation waiting for delegates", () => {
  // three circles, two of which have chosen
  async function waiting(): Promise<string> {
    const fedId = await formed({ joinIds: ["grocery", "tools"] });
    await delegate("bikes", 2);
    await delegate("grocery", 3);
    return fedId;
  }
  const message = /waiting for a delegate from Tools\./;

  it("takes no proposals", async () => {
    const fedId = await waiting();
    await expect(createProposal(2, fedId, { name: "Renamed" })).rejects.toThrow(message);
  });

  it("holds no meetings or events of its own", async () => {
    const fedId = await waiting();
    await expect(createEvent(2, gathering({ circleId: fedId, hostCircleId: fedId }))).rejects.toThrow(message);
    await expect(createEvent(2, gathering({ circleId: fedId, kind: "meeting", agenda: [{ category: "explore", title: "Hello" }] }))).rejects.toThrow(message);
    // a member's own event shown to it isn't the federation's to decide
    await expect(createEvent(2, gathering({ circleId: fedId }))).resolves.toBeDefined();
  });

  it("can't remove a chat message", async () => {
    const fedId = await waiting();
    const said = await sendChatMessage(3, fedId, { body: "hello", mentions: [] });
    await expect(proposeChatRemoval(2, said.id)).rejects.toThrow(message);
  });

  it("decides as usual once every circle has chosen", async () => {
    const fedId = await waiting();
    await delegate("tools", 5);
    await expect(createProposal(2, fedId, { name: "Renamed" })).resolves.toMatchObject({ proposal: { status: "open" } });
  });
});

describe("once a circle has consented", () => {
  it("takes no more answers from its members", async () => {
    const id = await released();
    await expect(respondToProposal(2, id, "object", "Changed my mind")).rejects.toThrow(/already consented/);
  });
});
