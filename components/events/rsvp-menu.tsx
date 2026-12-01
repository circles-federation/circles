import clsx from "clsx";
import { ArrowUturnLeftIcon, CheckIcon, ChevronDownIcon, PencilIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { DropdownMenu, type MenuItem } from "@/components/shared";
import { GOING_LOOK, RSVP_LOOK } from "./rsvp-button";

export type RsvpAnswer = "going" | "declined" | null;

interface RsvpMenuProps {
  answer: RsvpAnswer;
  onGoing: () => void;
  // opens the dialog that takes the note: to say you can't go, or to change it
  onDecline: () => void;
  onClear: () => void;
  // what the button says once answered
  labels?: { going: string; declined: string };
}

/* An event's RSVP: one button, saying your answer, that opens the choices
   (Going, Can't go, and once answered, taking it back). Used by the event page
   and the public page a guest sees. Up next keeps the one-tap RsvpButton. */
export function RsvpMenu({ answer, onGoing, onDecline, onClear, labels = { going: "Going", declined: "Can’t go" } }: RsvpMenuProps) {
  const items: MenuItem[] = [];
  if (answer !== "going") items.push({ label: "Going", icon: CheckIcon, onSelect: onGoing });
  if (answer !== "declined") items.push({ label: "Can’t go", icon: XMarkIcon, onSelect: onDecline });
  if (answer === "declined") items.push({ label: "Edit message", icon: PencilIcon, onSelect: onDecline });
  if (answer) items.push({ label: "Clear answer", icon: ArrowUturnLeftIcon, onSelect: onClear });

  return (
    <DropdownMenu
      label="Your RSVP"
      items={items}
      namedByContents
      buttonClassName={clsx(
        RSVP_LOOK,
        "hit ink-press px-6 py-3",
        answer === "going" ? clsx("status-pill-pale", GOING_LOOK) : answer === "declined" ? "bg-wash text-ink" : "bg-paper text-ink",
      )}
    >
      {() => (
        <span className="inline-flex items-center gap-1">
          {answer === "going" && <CheckIcon className="size-4" strokeWidth={3} aria-hidden />}
          {answer === "declined" && <XMarkIcon className="size-4" strokeWidth={3} aria-hidden />}
          {answer ? labels[answer] : "RSVP"}
          <ChevronDownIcon className="size-4" strokeWidth={2.5} aria-hidden />
        </span>
      )}
    </DropdownMenu>
  );
}
