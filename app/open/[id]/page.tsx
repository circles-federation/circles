import type { Metadata } from "next";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { PublicEventsPage } from "@/components/events/public-events.page";
import { getPublicEvents } from "@/lib/db/public-events";
import { getCurrentUserId } from "@/lib/session";
import { getCircleById } from "@/lib/db/circles";
import { isCircleMember } from "@/lib/circles.util";

// the same list is read by the page and by its metadata, in one request
const loadList = cache(getPublicEvents);

const appUrl = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

/* Not for search engines: the events are for people who've been pointed to
   the page, and listing every neighborhood's would be a directory of where
   people gather. There's no sitemap either. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const list = await loadList(id);
  const base: Metadata = { metadataBase: new URL(appUrl), robots: { index: false, follow: false }, referrer: "no-referrer" };
  if (!list) return base;
  const description = `Events open to the public in ${list.circleName}. RSVP as a guest.`;
  return {
    ...base,
    title: `Events in ${list.circleName} · Circles`,
    description,
    openGraph: { type: "website", siteName: "Circles", title: `Events in ${list.circleName}`, description },
  };
}

export const dynamic = "force-dynamic";

// a neighborhood's or the city's events that are open to the public, for
// anyone (proxy.ts lets /open/ through). A member has all of them, and more,
// in the app.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const list = await loadList(id);
  if (!list) notFound();
  // a member has these and more in the app, unless it's another neighborhood's
  const memberId = await getCurrentUserId();
  if (memberId && (list.isCity || isCircleMember((await getCircleById(list.circleId)) ?? undefined, memberId))) {
    redirect(list.isCity ? "/events" : `/circles/${list.circleId}/events`);
  }
  return <PublicEventsPage list={list} signedIn={!!memberId} />;
}
