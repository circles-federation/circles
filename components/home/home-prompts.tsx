"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ClockIcon, PlayIcon, UserCircleIcon } from "@heroicons/react/24/outline";
import { useAppState } from "@/components/providers/app-state-provider";
import { Button } from "@/components/shared";
import { PromptDeck, type Prompt } from "./prompt-deck";
import { useInstallPrompt } from "./install-app-prompt";
import { pushPrompt, usePushPrompt } from "./push-prompt";
import { circleCanHoldMeetings, circlesForMember, isRootCircle } from "@/lib/circles.util";
import { canPlayHiNeighbor } from "@/lib/game.util";
import { useMembers } from "@/lib/hooks";
import { availabilityPromptKey, gamePromptKey, markPromptAnswered, profilePromptKey, promptAnswered } from "@/lib/home-prompts";
import { isProfileBlank } from "@/lib/members.util";

const noSubscribe = () => () => {};

// whether a prompt's Not now has been tapped, on this device (see
// lib/home-prompts.ts), and tapping it
function useNotNow(key: string): [boolean, () => void] {
  const before = useSyncExternalStore(noSubscribe, () => promptAnswered(key), () => true);
  const [now, setNow] = useState(false);
  return [
    before || now,
    () => {
      markPromptAnswered(key);
      setNow(true);
    },
  ];
}

/* Home's one-time prompts, in the order they're dealt (see PromptDeck):
   installing the app always on top, wherever it's not installed and the
   browser can (the rest work better installed), then turning on push (it's about this device, and can only be asked in
   answer to a tap), then Hi, neighbor, once there are enough neighbors, then filling in a profile that's still as applying left
   it, then saying when you can do meetings.
   Playing is an answer to the game's card. Each leaves the deck once it's
   answered or no longer applies; the profile and availability prompts' main
   buttons aren't answers, since they go once there's something filled in.
   Nothing shows until this device's push status is known, so the deck
   doesn't reshuffle as it loads. */
export function HomePrompts() {
  const { profile, circles } = useAppState();
  const router = useRouter();
  const members = useMembers();
  const install = useInstallPrompt();
  const push = usePushPrompt();
  const [profileDismissed, dismissProfile] = useNotNow(profilePromptKey(profile.id));
  const [gameDismissed, dismissGame] = useNotNow(gamePromptKey(profile.id));
  const [availabilityDismissed, dismissAvailability] = useNotNow(availabilityPromptKey(profile.id));

  if (push.wanted === null) return null;
  const prompts: Prompt[] = [];
  if (install.prompt) prompts.push(install.prompt);
  if (push.wanted) prompts.push(pushPrompt(push));

  if (!gameDismissed && canPlayHiNeighbor(members, profile.homeCircleId, profile.id)) {
    prompts.push({
      id: "game",
      icon: PlayIcon,
      title: "Meet your neighbors",
      body: "Play Hi, neighbor to learn names and faces.",
      actions: (
        <>
          <Button
            size="compact"
            onClick={() => {
              dismissGame();
              router.push("/game");
            }}
          >
            Play
          </Button>
          <Button size="compact" variant="secondary" onClick={dismissGame}>Not now</Button>
        </>
      ),
    });
  }

  if (!profileDismissed && isProfileBlank(profile)) {
    prompts.push({
      id: "profile",
      icon: UserCircleIcon,
      title: "Tell your neighbors about yourself",
      body: "A few details help neighbors put a name to a face.",
      actions: (
        <>
          <Button size="compact" onClick={() => router.push("/profile/edit")}>Edit profile</Button>
          <Button size="compact" variant="secondary" onClick={dismissProfile}>Not now</Button>
        </>
      ),
    });
  }

  // null is never set; [] is set to not available, which is an answer. Only
  // asked of someone in a circle that holds meetings, where it's used.
  const meets = circlesForMember(profile.id, circles).some((c) => !isRootCircle(c) && circleCanHoldMeetings(c));
  if (!availabilityDismissed && profile.availability === null && meets) {
    prompts.push({
      id: "availability",
      icon: ClockIcon,
      title: "Say when you can meet",
      body: "So whoever plans a meeting can see who can make it. No one sees your whole schedule.",
      actions: (
        <>
          <Button size="compact" onClick={() => router.push("/settings/availability")}>Set times</Button>
          <Button size="compact" variant="secondary" onClick={dismissAvailability}>Not now</Button>
        </>
      ),
    });
  }

  return (
    <>
      <PromptDeck prompts={prompts} />
      {install.steps}
    </>
  );
}
