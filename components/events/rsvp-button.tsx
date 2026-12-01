import { CheckIcon } from "@heroicons/react/24/outline";
import clsx from "clsx";

interface RsvpButtonProps {
  going?: boolean;
  onToggle: () => void;
  big?: boolean;
}

export const RSVP_LOOK = "inline-flex cursor-pointer items-center gap-3 border border-ink font-sans text-xs font-bold tracking-caps whitespace-nowrap uppercase";

/* RSVPing, and nothing else: how many are going is said beside it, not
   inside it, where "RSVP 2" read as one label. */
// the pale-green Going, a status on its own (a guest's "You're going") and inside the button
export const GOING_LOOK = "bg-tint-leaf font-sans text-xs font-bold tracking-caps whitespace-nowrap text-on-action uppercase";

export function RsvpButton({ going, onToggle, big }: RsvpButtonProps) {
  const sizeClasses = big ? "py-3 px-6" : "py-3 px-4";

  return (
    <button
      onClick={onToggle}
      className={clsx(
        RSVP_LOOK,
        sizeClasses,
        "ink-press",
        // inside a pressed row (Up next) it keeps its own fill and text colour
        going ? clsx("status-pill-pale", GOING_LOOK) : "ink-press-badge bg-paper text-ink",
      )}
    >
      <span className="inline-flex items-center gap-1">
        {going && <CheckIcon className="size-4" strokeWidth={3} />}
        {going ? "Going" : "RSVP"}
      </span>
    </button>
  );
}

// what's left of the button once the event is over: how it went for you
export function RsvpEnded({ going, declined }: { going?: boolean; declined?: boolean }) {
  return (
    <div
      title="This event has already happened"
      className="ink-press-badge inline-flex cursor-not-allowed items-center gap-3 border border-faint bg-paper px-6 py-3 font-sans text-xs font-bold tracking-caps whitespace-nowrap text-soft uppercase"
    >
      <span className="inline-flex items-center gap-1">
        {going && <CheckIcon className="size-4" strokeWidth={3} />}
        {going ? "Attended" : declined ? "Couldn’t go" : "Ended"}
      </span>
    </div>
  );
}
