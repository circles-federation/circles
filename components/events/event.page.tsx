"use client";

import { AgendaSection } from "./agenda-section";
import { AttendeesSection } from "./attendees-section";
import { CancelledBanner } from "./cancelled-banner";
import { useState } from "react";
import { ConfirmModal, PageContainer } from "@/components/shared";
import { useToast } from "@/components/shared/toast";
import { sendMinutesAction } from "@/lib/db/actions";
import { canSendMinutes } from "@/lib/meeting-session.util";
import { EventDetailsSection } from "./event-details-section";
import { EventFacts } from "./event-facts";
import { EventMasthead } from "./event-masthead";
import { HostRsvpRow } from "./host-rsvp-row";

import { FinishedMeetingSection, MeetingSessionSection } from "./meeting-session-section";
import { RoleSlotsSection } from "./role-slots-section";
import { useEventSharing } from "./event-sharing";
import { ShiftStatusBanner } from "./shift-status-banner";
import { ArrowUpTrayIcon, CalendarDaysIcon, DocumentTextIcon, EnvelopeIcon, LinkSlashIcon, PencilIcon } from "@heroicons/react/24/outline";
import { useTopBarMenu } from "@/components/providers/top-bar-action-provider";
import type { TopBarMenuItem } from "@/components/shared";
import { indexCircles } from "@/lib/circles.util";
import { isPastEvent } from "@/lib/format.util";
import { useClock, useEventEnded } from "@/lib/hooks";
import { eventStartsAt, isAttending } from "@/lib/events.util";
import { useMeetingSession } from "@/lib/use-meeting-session";
import { awaitingConsent, canManageEvent, isMeeting } from "@/lib/governance.util";
import { useAppState } from "@/components/providers/app-state-provider";
import { ProposalBanner } from "@/components/circles/proposal-banner";
import type { Circle, Event, Member, Profile } from "@/lib/types";

interface EventPageProps {
  event: Event;
  profile: Profile;
  rsvpState: Record<string, boolean>;
  setRsvp: (eventId: string, going: boolean) => void;
  declineEvent: (eventId: string, message: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onOpenMember: (m: Member) => void;
  onOpenCircle: (c: Circle) => void;
  onToggleRoleSlot: (eventId: string, roleKey: string) => void;
}

/* The event detail page — composed from the sections below, each of which
   is self-sufficient given the event and the viewer's profile (they derive
   their own eligibility/visibility rules from lib/governance.util and
   lib/roles.util rather than taking a dozen precomputed booleans as props).
   This shell only owns cross-cutting app state (RSVP toggles) and the
   top-level "which panel applies to this event kind" decisions. */
export function EventPage({ event: e, profile, rsvpState, setRsvp, declineEvent, onOpenMember, onOpenCircle, onToggleRoleSlot }: EventPageProps) {
  // no calendar copy of an event that's already over
  const ended = useEventEnded(e);
  // a meeting or circle-hosted event its circle is still deciding: its proposal
  const { proposals, circles } = useAppState();
  const proposal = awaitingConsent(e) ? proposals.find((p) => p.eventId === e.id && p.status === "open") : undefined;

  /* The top bar's menu. Edit, for whoever manages it, until it's cancelled
     or over, or while its circle is still deciding it (what's proposed is
     what's consented to). Share: anyone may send a live, decided event to
     someone without an account; a meeting stays with its circle. Add to
     calendar, which can be chosen once you're going: the phone offers to add the file
     (app/api/events/[id]/calendar), but not while its circle is deciding it,
     since consenting marks you going and it may never be held. */
  // a meeting's session, kept current by its stream, which is opened only once
  // it could have begun, so the page of one still to come holds no connection
  const now = useClock();
  const meetingOpen = isMeeting(e) && !e.cancelled && !awaitingConsent(e) && now !== null && now >= eventStartsAt(e).getTime();
  const { session, adopt } = useMeetingSession(e.id, meetingOpen);
  const { showToast } = useToast();
  const [confirmSend, setConfirmSend] = useState(false);
  const circle = circles.find((c) => c.id === e.circleId);
  const canSend = session?.status === "finished" && !!circle && canSendMinutes(circle.roles ?? [], circle.members, session.facilitatorId, profile.id);
  const live = !e.cancelled && !ended && !awaitingConsent(e);
  const canEdit = canManageEvent(e, profile, indexCircles(circles)) && !e.cancelled && !isPastEvent(e) && !awaitingConsent(e);
  const sharing = useEventSharing(e.id, e.title, live && !isMeeting(e));
  const menu: TopBarMenuItem[] = [];
  if (canEdit) menu.push({ label: "Edit", href: `/events/${e.id}/edit`, icon: PencilIcon });
  if (live && !isMeeting(e)) {
    menu.push({ label: "Share", icon: ArrowUpTrayIcon, onSelect: sharing.share });
    if (sharing.stop) menu.push({ label: "Stop sharing", icon: LinkSlashIcon, onSelect: sharing.stop });
  }
  // once it's finished, its circle's members can correct the minutes
  if (session?.status === "finished") menu.push({ label: "Edit minutes", href: `/events/${e.id}/minutes`, icon: DocumentTextIcon });
  // the Secretary emails them to the circle and those who were there, once
  // they're done, and again if they correct them
  if (canSend) menu.push({ label: session.minutesSentAt ? "Send minutes again" : "Send minutes", icon: EnvelopeIcon, onSelect: () => setConfirmSend(true) });
  // shown before you're going, but only to be chosen once you are
  if (live) menu.push({ label: "Add to calendar", href: `/api/events/${e.id}/calendar`, file: true, icon: CalendarDaysIcon, disabled: !(isAttending(e, profile.id) || rsvpState[e.id]) });
  useTopBarMenu(menu);

  return (
    <PageContainer size="wide">
      <EventMasthead event={e} />

      <CancelledBanner event={e} />

      {proposal && <ProposalBanner proposal={proposal} memberId={profile.id} className="mt-6" />}


      {!e.cancelled && <ShiftStatusBanner event={e} />}

      {/* the meeting card is the page's main job once it's time, so it leads the RSVP */}
      {isMeeting(e) && <MeetingSessionSection event={e} session={session} />}

      {/* two columns from 960px: its details and roles on the left, its When
          and Where, host and RSVP, and who's going on the right. On a phone the
          columns dissolve (contents) and `order` puts the sections back in one
          run (When and Where first, under the masthead and any notices). */}
      <div className="flex flex-col min-[960px]:grid min-[960px]:grid-cols-[1.15fr_1fr] min-[960px]:items-start min-[960px]:gap-x-12">
        <div className="contents min-[960px]:flex min-[960px]:flex-col">
          {/* a meeting has its agenda where another event has its description */}
          <div className="order-2 empty:hidden">
            {isMeeting(e) ? session?.status === "finished" ? <FinishedMeetingSection session={session} /> : <AgendaSection event={e} /> : <EventDetailsSection event={e} />}
          </div>
          <div className="order-3 empty:hidden">
            <RoleSlotsSection event={e} profile={profile} onToggleRoleSlot={onToggleRoleSlot} onOpenMember={onOpenMember} />
          </div>
        </div>
        <div className="contents min-[960px]:flex min-[960px]:flex-col">
          {/* once, for every width: first in the right column from 960px, and on a
              phone, with no order, ahead of everything that has one */}
          <div className="mt-2 min-[960px]:mt-0">
            <EventFacts event={e} closed={!!e.cancelled || ended} />
          </div>
          <div className="order-1">
            <HostRsvpRow
              event={e}
              going={rsvpState[e.id]}
              viewerId={profile.id}
              attendeeCount={e.rsvps.length + (e.guests?.length ?? 0) + (session?.guests.length ?? 0)}
              onOpenCircle={onOpenCircle}
              onOpenMember={onOpenMember}
              onRsvp={(going) => setRsvp(e.id, going)}
              onDecline={async (message) => {
                const result = await declineEvent(e.id, message);
                return result.ok ? null : result.error;
              }}
            />
          </div>
          <div className="order-4 empty:hidden">
            <AttendeesSection event={e} profile={profile} onOpenMember={onOpenMember} meetingGuests={session?.guests} />
          </div>
        </div>
      </div>

      {sharing.dialogs}

      {confirmSend && session && (
        <ConfirmModal
          title={session.minutesSentAt ? "Email the minutes again?" : "Email the minutes?"}
          message="They go to the circle’s members and everyone who was here, as they stand now."
          confirmLabel="Send"
          cancelLabel="Not yet"
          tone="ink"
          onCancel={() => setConfirmSend(false)}
          onConfirm={() => {
            setConfirmSend(false);
            void sendMinutesAction(e.id).then((result) => {
              if (result.ok) {
                adopt(result.value);
                showToast({ message: "Minutes sent.", tone: "success" });
              } else showToast({ title: "Couldn’t send the minutes", message: result.error, tone: "error" });
            });
          }}
        />
      )}
    </PageContainer>
  );
}
