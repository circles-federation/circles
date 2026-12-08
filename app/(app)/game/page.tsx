"use client";

import { useSyncExternalStore } from "react";
import { HiNeighborPage } from "@/components/game/hi-neighbor.page";
import { useAppState } from "@/components/providers/app-state-provider";
import { useGoBack } from "@/components/providers/back-handler-provider";
import { EmptyState, PageContainer } from "@/components/shared";
import { canPlayHiNeighbor } from "@/lib/game.util";
import { useMembers } from "@/lib/hooks";

const noSubscribe = () => () => {};

// Hi, neighbor. With no page behind it (opened by a link, or reloaded) it goes
// back to your own neighborhood's page
export default function Page() {
  const members = useMembers();
  const { profile } = useAppState();
  const home = profile.homeCircleId ? `/circles/${profile.homeCircleId}` : "/circles";
  const goBack = useGoBack(home);
  // a game is shuffled, so it's dealt in the browser only: dealt on the
  // server as well, the two wouldn't match
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);

  // it's only offered once there are enough neighbors, but the URL can still be
  // opened
  if (!canPlayHiNeighbor(members, profile.homeCircleId, profile.id)) {
    return (
      <PageContainer size="normal">
        <EmptyState action={{ label: profile.homeCircleId ? "Your neighborhood" : "Browse circles", href: home }}>{profile.homeCircleId ? "Hi, neighbor is ready once three neighbors have joined." : "Hi, neighbor needs a neighborhood, and you’re not in one yet."}</EmptyState>
      </PageContainer>
    );
  }
  if (!inBrowser) return null;
  return <HiNeighborPage members={members} profile={profile} onExit={goBack} />;
}
