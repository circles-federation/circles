import { useState } from "react";
import { DeclineDialog } from "./decline-dialog";
import { RsvpEnded } from "./rsvp-button";
import { RsvpMenu } from "./rsvp-menu";
import { Avatar, Eyebrow } from "@/components/shared";
import { hostingCircleId, isProposal, organizerCredit } from "@/lib/governance.util";
import { useCirclesById, useMemberById, useEventEnded } from "@/lib/hooks";
import { declineOf } from "@/lib/events.util";
import { hasRoles, roleShort, shiftAtRisk, shiftNeedsSlots } from "@/lib/roles.util";
import type { Circle, Event, Member } from "@/lib/types";

interface HostRsvpRowProps {
  event: Event;
  going?: boolean;
  viewerId: number;
  attendeeCount: number;
  onOpenCircle: (circle: Circle) => void;
  onOpenMember: (member: Member) => void;
  onRsvp: (going: boolean) => void;
  // saves "can't go" and its note, returning why not if it couldn't be
  onDecline: (message: string) => Promise<string | null>;
}

/* Who's hosting/proposing this event and which circle it's for (who can see
   it), plus the right-side action: an RSVP toggle for ordinary events, a
   signed-up count for role-slotted ones, or nothing for a meeting or
   circle-hosted event its circle hasn't consented to yet (its proposal is
   where that's answered). When a circle hosts, it's named as the host and the
   person who created it as its proposer. */
export function HostRsvpRow({ event: e, going, viewerId, attendeeCount, onOpenCircle, onOpenMember, onRsvp, onDecline }: HostRsvpRowProps) {
  const byId = useCirclesById();
  const memberById = useMemberById();
  const host = memberById(e.organizerId);
  const hostCircleId = hostingCircleId(e);
  const hostCircle = hostCircleId ? byId[hostCircleId] : undefined;
  const proposal = isProposal(e);
  const [declining, setDeclining] = useState(false);
  const decline = declineOf(e, viewerId);
  // who reads a note left with "can't go" (readsDeclineMessages)
  const readers = hostCircle ? `members of ${hostCircle.name}` : e.organizerId === viewerId ? "you" : (host?.name ?? "the host");
  // over once it's ended, not just from the next day: nothing more to do on it
  const past = useEventEnded(e);
  const roleStatus = e.cancelled ? "Not running" : shiftAtRisk(e) ? "At risk" : shiftNeedsSlots(e) ? "Needs roles" : "Shift on";
  // a short slot is a heads-up, so yellow — as a highlight under ink, since
  // yellow text wouldn't read on white
  const roleStatusClass = e.cancelled ? "text-soft" : shiftAtRisk(e) || shiftNeedsSlots(e) ? "bg-warning px-1.5 py-0.5 text-on-action" : "text-leaf";

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-faint py-5">
      {/* a long name wraps beside the photo, which keeps its size */}
      <div className="flex min-w-0 items-center gap-3">
        {host && (
          <button onClick={() => onOpenMember(host)} aria-label={host.name} className="hit shrink-0 cursor-pointer border-none bg-transparent p-0">
            <Avatar member={host} size={40} />
          </button>
        )}
        <div className="min-w-0 text-left">
          <Eyebrow className="text-soft">
            {hostCircle || !proposal ? "Hosted by" : "Proposed by"}
          </Eyebrow>
          {hostCircle ? (
            <button onClick={() => onOpenCircle(hostCircle)} className="hit block cursor-pointer border-none bg-transparent p-0 text-left font-sans text-base font-bold">
              {hostCircle.name}
            </button>
          ) : host && (
            <button onClick={() => onOpenMember(host)} className="hit block cursor-pointer border-none bg-transparent p-0 text-left font-sans text-base font-bold">
              {host.name}
            </button>
          )}
          {hostCircle && host && (
            <button
              onClick={() => onOpenMember(host)}
              className="hit mt-0.5 block cursor-pointer border-none bg-transparent p-0 text-left font-serif text-sm text-soft underline underline-offset-2"
            >
              {organizerCredit(e, host.name)}
            </button>
          )}
        </div>
      </div>
      {/* RSVPs open once its circle has consented; a cancelled event takes
          none, though its attendees are still listed below */}
      {!hasRoles(e) && !proposal && !e.cancelled && (
        <div className="flex items-center gap-4">
          <span className="font-sans text-sm font-semibold whitespace-nowrap text-soft">{attendeeCount} {past ? "went" : "going"}</span>
          {past ? (
            <RsvpEnded going={going} declined={!!decline} />
          ) : (
            <RsvpMenu answer={going ? "going" : decline ? "declined" : null} onGoing={() => onRsvp(true)} onDecline={() => setDeclining(true)} onClear={() => onRsvp(false)} />
          )}
        </div>
      )}
      {hasRoles(e) && !proposal && (
        <div className="text-right">
          <Eyebrow className={roleStatusClass}>{roleStatus}</Eyebrow>
          <div className="font-sans text-base font-extrabold">{e.roles.reduce((n, r) => n + roleShort(r), 0)} signed up</div>
        </div>
      )}
      {declining && !past && (
        <DeclineDialog initialMessage={decline?.message} editing={!!decline} readers={readers} onClose={() => setDeclining(false)} onSave={onDecline} />
      )}
    </div>
  );
}
