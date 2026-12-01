import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Tx } from "./client";
import { insertFederation } from "./circles";
import { UserFacingError } from "./errors";
import { enqueueProposalNotifications } from "./notifications";
import { circleMembers, circleProposals, circleRoles, circles, proposalDeciders, proposalResponses } from "./schema";
import { groupBy } from "./util";
import { DELEGATE } from "@/lib/circle-roles.util";
import { delegateWaitMessage, federationRefusal, federationStep, type FederationState } from "@/lib/federation.util";
import { PROPOSAL_WINDOW_MS } from "@/lib/proposals.util";
import type { DeciderStage, ProposalDecider } from "@/lib/types";

export class FederationError extends UserFacingError {}

/* A coordinating-circle proposal (kind "coordinating_circle"), the data side
   of lib/federation.util.ts: which circles decide it, how far each has got
   and the federation made when it passes. It lives apart from
   lib/db/proposals.ts, which calls into it, because it holds the one proposal
   that is decided by several circles, in stages. What writes here runs in the
   caller's transaction, with the proposal's row locked. */

type ProposalRow = typeof circleProposals.$inferSelect;
export type FederationOutcome = "waiting" | "passed" | "lapsed";

const iso = (d: Date | null) => (d ? d.toISOString() : undefined);

// each proposal's deciding circles, in stage order
export async function decidersByProposal(tx: Tx | typeof db, proposalIds: string[]): Promise<Map<string, ProposalDecider[]>> {
  if (proposalIds.length === 0) return new Map();
  const rows = await tx.select().from(proposalDeciders).where(inArray(proposalDeciders.proposalId, proposalIds)).orderBy(asc(proposalDeciders.stage), asc(proposalDeciders.circleId));
  return groupBy(
    rows,
    (r) => r.proposalId,
    (r): ProposalDecider => ({
      circleId: r.circleId,
      stage: r.stage,
      ...(r.releasedAt ? { releasedAt: iso(r.releasedAt)! } : {}),
      ...(r.closesAt ? { closesAt: iso(r.closesAt)! } : {}),
      ...(r.passedAt ? { passedAt: iso(r.passedAt)! } : {}),
    })
  );
}

/* The members who can see and answer it: those of the circles it has been
   released to. The others' circles aren't told of it until the first has
   consented, so to them it doesn't exist. */
export async function releasedMemberIds(tx: Tx, proposalId: string): Promise<number[]> {
  const rows = await tx
    .selectDistinct({ id: circleMembers.memberId })
    .from(circleMembers)
    .innerJoin(proposalDeciders, eq(proposalDeciders.circleId, circleMembers.circleId))
    .where(and(eq(proposalDeciders.proposalId, proposalId), isNotNull(proposalDeciders.releasedAt)));
  return rows.map((r) => r.id);
}

async function membersOf(tx: Tx, circleIds: string[]): Promise<Map<string, number[]>> {
  if (circleIds.length === 0) return new Map();
  const rows = await tx.select({ circleId: circleMembers.circleId, memberId: circleMembers.memberId }).from(circleMembers).where(inArray(circleMembers.circleId, circleIds));
  return groupBy(rows, (r) => r.circleId, (r) => r.memberId);
}

// whether they're in a circle that has been asked and hasn't yet consented,
// so still has an answer to give
export async function hasPendingCircle(tx: Tx, proposalId: string, memberId: number): Promise<boolean> {
  const [row] = await tx
    .select({ circleId: proposalDeciders.circleId })
    .from(proposalDeciders)
    .innerJoin(circleMembers, eq(circleMembers.circleId, proposalDeciders.circleId))
    .where(and(eq(proposalDeciders.proposalId, proposalId), eq(circleMembers.memberId, memberId), isNotNull(proposalDeciders.releasedAt), isNull(proposalDeciders.passedAt)))
    .limit(1);
  return !!row;
}

/* Record who decides a proposal just made: the proposer's circle is released
   now, with the proposal's own window, and the others wait. */
export async function openFederation(tx: Tx, row: ProposalRow, ownCircleId: string, joinIds: string[]): Promise<void> {
  await tx.insert(proposalDeciders).values([
    { proposalId: row.id, circleId: ownCircleId, stage: 1 as DeciderStage, releasedAt: row.createdAt, closesAt: row.closesAt },
    ...joinIds.map((circleId) => ({ proposalId: row.id, circleId, stage: 2 as DeciderStage })),
  ]);
}

/* Whether it can still go ahead, or why not: checked when the others are
   released and again when it would pass, since the circles may have changed
   in the days between (archived, or moved into a federation by another
   proposal). Locks the circles it names, in id order so two of these can't
   wait on each other. */
export async function federationProblem(tx: Tx, row: ProposalRow): Promise<string | null> {
  const deciders = await tx.select().from(proposalDeciders).where(eq(proposalDeciders.proposalId, row.id));
  const parentId = row.changes.parentId;
  const ids = [...deciders.map((d) => d.circleId), ...(parentId ? [parentId] : [])];
  const locked = await tx.select().from(circles).where(inArray(circles.id, ids)).orderBy(asc(circles.id)).for("update");
  const place = new Map(locked.map((c) => [c.id, c]));
  const grandparents = locked.flatMap((c) => (c.parentId && !place.has(c.parentId) ? [c.parentId] : []));
  const above = grandparents.length > 0 ? await tx.select().from(circles).where(inArray(circles.id, grandparents)) : [];
  const byId = Object.fromEntries([...locked, ...above].map((c) => [c.id, { type: c.type, parentId: c.parentId, ...(c.features ? { features: c.features } : {}) }]));

  for (const d of deciders) {
    const c = place.get(d.circleId);
    if (!c || c.archivedAt) return "One of the circles is no longer there.";
    const refusal = federationRefusal(byId[c.id]!, byId);
    if (refusal) return `${c.name}: ${refusal.toLowerCase()}.`;
  }
  const parent = parentId ? place.get(parentId) : undefined;
  if (!parent || parent.archivedAt || (parent.type !== "neighborhood" && parent.parentId !== null)) return "Where the federation would sit is no longer available.";
  return null;
}

async function loadState(tx: Tx, row: ProposalRow): Promise<FederationState> {
  const deciders = await tx.select().from(proposalDeciders).where(eq(proposalDeciders.proposalId, row.id));
  const responses = await tx.select().from(proposalResponses).where(eq(proposalResponses.proposalId, row.id));
  const members = await membersOf(tx, deciders.map((d) => d.circleId));
  return {
    proposerId: row.proposerId,
    deciders: deciders.map((d) => ({ circleId: d.circleId, stage: d.stage, memberIds: members.get(d.circleId) ?? [], passed: d.passedAt !== null })),
    responses: responses.map((r) => ({ memberId: r.memberId, response: r.response })),
  };
}

/* Take it as far as it can go now: pass the circles that have consented,
   release the rest when the first has, and say whether the whole proposal
   passes (every circle has) or can't go on. `atDeadline` is the poller
   finding its window ended, when silence is consent. Releasing tells the
   other circles' members, but those who have already consented (they're in
   the first circle too) and its proposer. */
export async function advanceFederation(tx: Tx, row: ProposalRow, now: Date, atDeadline: boolean): Promise<FederationOutcome> {
  const state = await loadState(tx, row);
  const step = federationStep(state, atDeadline);
  if (step.passed.length > 0) {
    await tx.update(proposalDeciders).set({ passedAt: now }).where(and(eq(proposalDeciders.proposalId, row.id), inArray(proposalDeciders.circleId, step.passed)));
  }
  if (step.release) {
    if (await federationProblem(tx, row)) return "lapsed";
    const closesAt = new Date(now.getTime() + PROPOSAL_WINDOW_MS);
    await tx.update(proposalDeciders).set({ releasedAt: now, closesAt }).where(and(eq(proposalDeciders.proposalId, row.id), eq(proposalDeciders.stage, 2)));
    await tx.update(circleProposals).set({ closesAt }).where(eq(circleProposals.id, row.id));
    const asked = new Set(state.deciders.filter((d) => d.stage === 2).flatMap((d) => d.memberIds));
    for (const r of state.responses) if (r.response !== "object") asked.delete(r.memberId);
    asked.delete(row.proposerId);
    await enqueueProposalNotifications(tx, row.id, "opened", [...asked]);
    // some may have no one left to ask: their members are the proposer, or
    // have answered in the first circle
    return advanceFederation(tx, row, now, false);
  }
  if (step.done) return (await federationProblem(tx, row)) ? "lapsed" : "passed";
  return "waiting";
}

/* It passed: make the federation and move every circle into it. It has no
   members until its circles choose their delegates, so a Delegate role one
   still holds from an earlier type (a Circle since made a co-op) is dropped,
   or it would count as chosen with no seat to show for it. Already checked
   (advanceFederation), in this same transaction. It's recorded on the
   proposal, so its page can lead there. */
export async function startFederation(tx: Tx, row: ProposalRow): Promise<string> {
  const { name, tagline, parentId } = row.changes;
  if (!name || !parentId) throw new FederationError("That federation can't be formed.");
  const deciders = await tx.select({ circleId: proposalDeciders.circleId }).from(proposalDeciders).where(eq(proposalDeciders.proposalId, row.id));
  const id = await insertFederation(tx, row.proposerId, { name, tagline: tagline ?? "", parentId });
  await tx.delete(circleRoles).where(and(inArray(circleRoles.circleId, deciders.map((d) => d.circleId)), eq(circleRoles.builtin, true), eq(circleRoles.label, DELEGATE)));
  await tx
    .update(circles)
    .set({ parentId: id, lastEditedBy: row.proposerId, lastEditedAt: new Date() })
    .where(inArray(circles.id, deciders.map((d) => d.circleId)));
  await tx.update(circleProposals).set({ subjectCircleId: id }).where(eq(circleProposals.id, row.id));
  return id;
}
// whether any of these circles is already part of a proposal still open
export async function circlesInOpenFederation(tx: Tx, circleIds: string[]): Promise<string[]> {
  const rows = await tx
    .select({ circleId: proposalDeciders.circleId })
    .from(proposalDeciders)
    .innerJoin(circleProposals, eq(circleProposals.id, proposalDeciders.proposalId))
    .where(and(inArray(proposalDeciders.circleId, circleIds), eq(circleProposals.status, "open")));
  return rows.map((r) => r.circleId);
}

export const lockCircles = async (tx: Tx, ids: string[]): Promise<void> => {
  await tx.select({ id: circles.id }).from(circles).where(inArray(circles.id, ids)).orderBy(asc(circles.id)).for("update");
};

const inside = alias(circles, "federation_circle");

/* Why a federation can't decide anything by consent yet, or null for one that
   can, and for any other circle: every circle inside it has to have chosen its
   delegate, so none is left out of its first decisions. */
export async function federationHold(tx: Tx | typeof db, circleId: string): Promise<string | null> {
  const waiting = await tx
    .select({ federation: circles.name, name: inside.name })
    .from(inside)
    .innerJoin(circles, eq(circles.id, inside.parentId))
    .leftJoin(circleRoles, and(eq(circleRoles.circleId, inside.id), eq(circleRoles.builtin, true), eq(circleRoles.label, DELEGATE), isNotNull(circleRoles.memberId)))
    .where(and(eq(circles.id, circleId), eq(circles.type, "federation"), isNull(inside.archivedAt), isNull(circleRoles.id)))
    .orderBy(asc(inside.name));
  return waiting[0] ? delegateWaitMessage(waiting[0].federation, waiting.map((w) => w.name)) : null;
}
