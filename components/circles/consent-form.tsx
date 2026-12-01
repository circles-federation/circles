"use client";

import { useEffect, useState } from "react";
import { useDelegateHold } from "@/lib/hooks";
import type { ConsentField } from "@/lib/proposals.util";
import clsx from "clsx";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import type { Circle, CircleProposal } from "@/lib/types";
import { ProposalBanner } from "./proposal-banner";

const TOP_ID = "consent-form-top";

/* A problem with what a Manage circle page proposes: shown under its field
   (or, from the server, which doesn't say which, at the top of the page),
   scrolled to and focused, and cleared as soon as that field's edited.
   Fields wrap themselves in an element with the id `field-<name>`. */
export function useConsentError() {
  const [consentError, setConsentError] = useState<{ field: ConsentField | null; message: string } | null>(null);
  useEffect(() => {
    if (!consentError) return;
    const el = document.getElementById(consentError.field ? `field-${consentError.field}` : TOP_ID);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled)")?.focus({ preventScroll: true });
  }, [consentError]);
  const clearError = (field: ConsentField) => setConsentError((e) => (e && (e.field === field || e.field === null) ? null : e));
  const fieldError = (field: ConsentField) =>
    consentError?.field === field && <p className="mt-2 font-sans text-sm font-bold text-danger">{consentError.message}</p>;
  return { consentError, setConsentError, clearError, fieldError };
}

/* The top of a page whose changes need the circle's consent (Details,
   Roles): while a change to the circle is open for consent, that it's
   locked and why — a circle decides one change at a time — with the open
   proposal, the way to it; for a federation still waiting for delegates, that
   (useDelegateHold); and an error from the server. That saving
   proposes is said by the top bar's orange Propose button, not here. */
export function ConsentNotice({ circle, openProposal, memberId, error }: { circle: Circle; openProposal?: CircleProposal; memberId: number; error?: string | null }) {
  const hold = useDelegateHold(circle);
  // an empty anchor still, so a server error has somewhere to scroll to
  if (!openProposal && !hold && !error) return <div id={TOP_ID} />;
  return (
    <div id={TOP_ID} className="mb-6">
      {hold && <DelegateHold message={hold} />}
      {openProposal && (
        <div className="bg-wash p-4">
          <div className="flex items-center gap-2 font-sans text-base font-extrabold">
            <LockClosedIcon className="size-5 shrink-0" strokeWidth={2} aria-hidden />
            Locked while a proposal is open
          </div>
          <p className="mt-1.5 max-w-[42em] font-serif text-sm leading-normal text-soft">
            {circle.name} decides one change at a time, so nothing here can be proposed until this one is decided.
          </p>
          <ProposalBanner proposal={openProposal} memberId={memberId} className="mt-4 bg-paper" />
        </div>
      )}
      {error && <p className={clsx("font-sans text-sm font-bold text-danger", (openProposal || hold) && "mt-3")}>{error}</p>}
    </div>
  );
}

// a federation that can't decide anything yet, and who it's waiting for
export function DelegateHold({ message, className }: { message: string; className?: string }) {
  return (
    <div className={clsx("bg-wash p-4", className)}>
      <div className="flex items-center gap-2 font-sans text-base font-extrabold">
        <LockClosedIcon className="size-5 shrink-0" strokeWidth={2} aria-hidden />
        Waiting for delegates
      </div>
      <p className="mt-1.5 max-w-[42em] font-serif text-sm leading-normal text-soft">{message}</p>
    </div>
  );
}
