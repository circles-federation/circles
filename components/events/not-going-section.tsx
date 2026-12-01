import { Avatar, Eyebrow } from "@/components/shared";
import { useEventEnded, useMemberById } from "@/lib/hooks";
import { GuestPlaceholder } from "./guest-placeholder";
import type { Event, Member, Profile } from "@/lib/types";

interface NotGoingSectionProps {
  event: Event;
  profile: Profile;
  onOpenMember: (m: Member) => void;
}

/* Who's said they can't go, each with the note they left as a quote bubble
   beside their photo. Everyone sees who; the server only sends a note to its
   author and the host, so a bubble is drawn wherever there's one to draw. */
export function NotGoingSection({ event: e, profile, onOpenMember }: NotGoingSectionProps) {
  const memberById = useMemberById();
  const ended = useEventEnded(e);
  const declined = (e.declines ?? []).flatMap((d) => {
    const member = memberById(d.memberId);
    return member ? [{ member, message: d.message }] : [];
  });
  const guests = e.guestDeclines ?? [];
  const count = declined.length + guests.length;
  if (count === 0) return null;

  return (
    <section className="pt-8">
      <div className="flex items-center gap-3">
        <Eyebrow>{ended ? "Couldn’t go" : "Not going"}</Eyebrow>
        <span className="border border-ink bg-paper px-1.5 py-0.5 font-sans text-label leading-none font-bold tabular-nums">{count}</span>
      </div>
      <ul className="m-0 mt-4 flex list-none flex-col gap-4 p-0">
        {declined.map(({ member: m, message }) => (
          <li key={m.id} className="flex items-start gap-3">
            <button onClick={() => onOpenMember(m)} aria-label={m.name} className="hit shrink-0 cursor-pointer border-none bg-transparent p-0">
              <Avatar member={m} size={44} />
            </button>
            <div className="min-w-0 flex-1">
              <button onClick={() => onOpenMember(m)} className="hit block cursor-pointer border-none bg-transparent p-0 text-left font-sans text-sm font-bold">
                {m.name}{m.id === profile.id ? " (you)" : ""}
              </button>
              <Said message={message} otherwise={m.role} />
            </div>
          </li>
        ))}
        {guests.map((g, i) => (
          <li key={i} className="flex items-start gap-3">
            <GuestPlaceholder />
            <div className="min-w-0 flex-1">
              <div className="font-sans text-sm font-bold">{g.name}</div>
              <Said message={g.message} otherwise="Guest" />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// their note in a bubble pointing back at their photo, or without one the same
// line as on who's going
function Said({ message, otherwise }: { message?: string; otherwise: string }) {
  if (!message) return <span className="mt-0.5 block font-serif text-sm leading-snug text-soft">{otherwise}</span>;
  return (
    <blockquote className="relative m-0 mt-2 w-fit max-w-full bg-paper px-4 py-3 font-serif text-base leading-normal break-words whitespace-pre-line text-body before:absolute before:top-3 before:-left-1 before:size-2 before:rotate-45 before:bg-paper">
      {message}
    </blockquote>
  );
}
