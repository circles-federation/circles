"use client";

import { Eyebrow } from "@/components/shared";
import { useCirclesById } from "@/lib/hooks";
import type { CircleProposal, ProposalDecider } from "@/lib/types";

// the heading over one circle's part of a federation's answers: which circle,
// and where it stands
export function FederationDeciderHeading({ proposal: p, decider: d }: { proposal: CircleProposal; decider: ProposalDecider }) {
  const byId = useCirclesById();
  const first = byId[p.circleId]?.name ?? "the first circle";
  const status = d.passedAt ? "Consented" : p.status !== "open" ? "Didn't consent" : d.releasedAt ? "Deciding" : `Asked once ${first} consents`;
  return (
    <>
      <Eyebrow className="text-soft">{byId[d.circleId]?.name ?? "A circle"}</Eyebrow>
      <p className="mt-1 font-sans text-sm text-soft">{status}</p>
    </>
  );
}
