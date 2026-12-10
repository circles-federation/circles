import Link from "next/link";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { DateTile } from "./date-tile";
import { ButtonLink, EmptyState, Eyebrow, MastheadGlow } from "@/components/shared";
import { meetingLink } from "@/lib/events.util";
import { MONTHS, WEEKDAYS, fmtTime, parseDay } from "@/lib/format.util";
import type { PublicEventList } from "@/lib/types";

const dayLabel = (iso: string) => {
  const d = parseDay(iso);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
};

/* The events a neighborhood or the city has opened to the public
   (/open/[id]), for anyone without an account: the Circles wordmark, the
   place, its upcoming events as a list of boxed rows each leading to its page
   (/e/<id>, where a guest RSVPs), and at the foot how to join. Built from
   PublicEventList alone, so no member id can reach it: a host's first name and
   how many are going, never who. A Server Component, like the shared event
   page. */
export function PublicEventsPage({ list, signedIn = false }: { list: PublicEventList; signedIn?: boolean }) {
  return (
    <div className="relative isolate min-h-dvh overflow-x-clip bg-page px-6 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(3rem+env(safe-area-inset-bottom))] [--top-bar-height:0px]">
      <MastheadGlow tall />
      <div className="mx-auto w-full max-w-170">
        <Link href="/" className="font-sans text-sm font-extrabold tracking-heading text-ink no-underline">
          Circles
        </Link>
        <header className="mt-8">
          <Eyebrow>Public events</Eyebrow>
          <h1 className="mt-4 font-sans text-title leading-[0.95] font-extrabold tracking-display wrap-anywhere">{list.circleName}</h1>
          <p className="mt-4 max-w-[34em] font-serif text-lg text-body">Events anyone can come to. RSVP as a guest, no account needed.</p>
        </header>

        <section className="mt-10" aria-label="Upcoming events">
          {list.events.length === 0 ? (
            <EmptyState>Nothing is open to the public right now. Check back soon.</EmptyState>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {list.events.map((e) => {
                const place = meetingLink(e.location) ? "Online" : e.location;
                return (
                  <li key={e.id}>
                    <Link href={`/e/${encodeURIComponent(e.id)}`} className="ink-press flex items-start gap-4 border border-ink bg-paper p-4 text-ink no-underline">
                      <DateTile iso={e.date} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-sans text-lg leading-tight font-extrabold tracking-snug wrap-anywhere">{e.title}</span>
                        <span className="mt-1 block font-serif text-sm text-soft">
                          {dayLabel(e.date)} · {fmtTime(e.start)}–{fmtTime(e.end)}
                        </span>
                        <span className="block font-serif text-sm text-soft wrap-anywhere">{place}</span>
                        <span className="mt-2 block font-serif text-sm text-soft">
                          Hosted by {e.hostCircleName ?? e.hostName}
                          {e.going > 0 && ` · ${e.going} going`}
                        </span>
                      </span>
                      <ChevronRightIcon className="mt-1 size-5 shrink-0" strokeWidth={2.5} aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {!signedIn && (
        <footer className="mt-12 border border-ink bg-paper p-6">
          <h2 className="font-sans text-2xl leading-tight font-extrabold tracking-heading">Have an event of your own?</h2>
          <p className="mt-2 max-w-[30em] font-serif text-lg text-body">Join Circles to host events, RSVP in a tap and organize with your neighbors.</p>
          <ButtonLink href={list.isCity ? "/join" : `/join?neighborhood=${encodeURIComponent(list.circleId)}`} size="default" className="mt-5 w-full py-4 text-sm min-[600px]:w-fit">
            Join Circles
          </ButtonLink>
          <p className="mt-4 font-sans text-sm text-soft">
            Already a member?{" "}
            <Link href="/" className="font-bold text-ink underline underline-offset-2">
              Sign in
            </Link>
          </p>
        </footer>
        )}
      </div>
    </div>
  );
}
