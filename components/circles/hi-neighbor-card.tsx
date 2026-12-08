import Link from "next/link";
import { ChevronRightIcon, PlayIcon } from "@heroicons/react/24/outline";

// the way into the game from your own neighborhood's page, in plain sight
export function HiNeighborCard() {
  return (
    <Link href="/game" className="ink-press flex items-center gap-4 border border-ink bg-paper p-4 text-ink no-underline">
      <PlayIcon className="size-6 shrink-0" strokeWidth={2} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-sans text-base font-extrabold">Hi, neighbor</span>
        <span className="block font-serif text-sm">Learn your neighbors’ names.</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0" strokeWidth={2.5} aria-hidden />
    </Link>
  );
}
