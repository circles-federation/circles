"use client";

import { Suspense } from "react";
import { notFound, useParams } from "next/navigation";
import { EventPage } from "@/components/events/event.page";
import { useAppState } from "@/components/providers/app-state-provider";
import { useAppNav } from "@/lib/hooks";
import { useSettledMissing } from "@/lib/use-found-or-reload";
import { PageLoading } from "@/components/shared/page-loading";

function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const {
    events, rsvpState, setRsvp, declineEvent,
    toggleRoleSlot, profile,
  } = useAppState();
  const nav = useAppNav();

  const event = events.find((e) => e.id === id);
  const missing = useSettledMissing(!!event, id);
  if (!event) {
    if (missing) notFound();
    return <PageLoading />;
  }

  return (
    <EventPage
      event={event}
      profile={profile}
      rsvpState={rsvpState}
      setRsvp={setRsvp}
      declineEvent={declineEvent}
      onOpenMember={nav.openMember}
      onOpenCircle={(c) => nav.openCircle(c)}
      onToggleRoleSlot={toggleRoleSlot}
    />
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <EventDetail />
    </Suspense>
  );
}
