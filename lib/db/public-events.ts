import { eq, inArray } from "drizzle-orm";
import { db } from "./client";
import { getOpenEvents } from "./events";
import { circles, members } from "./schema";
import { circleCanListEvents } from "@/lib/circles.util";
import type { PublicEventList } from "@/lib/types";

/* The public events page of a neighborhood or the city (/open/[id]): what a
   stranger sees of the events its members have opened to the public, and the
   one place that's decided. Like getSharedEvent it returns a type with no
   member ids: the host's first name, the circle hosting it, when and where,
   and how many are going, never who. Nothing here is ever cached with a
   member's view of it. Null for anything that isn't a live circle that has
   such a page, so a private group, an archived circle and a missing one are
   alike to a visitor. */
export async function getPublicEvents(circleId: string): Promise<PublicEventList | null> {
  const [circle] = await db.select({ id: circles.id, name: circles.name, type: circles.type, parentId: circles.parentId, archivedAt: circles.archivedAt }).from(circles).where(eq(circles.id, circleId));
  if (!circle || circle.archivedAt !== null || !circleCanListEvents(circle)) return null;

  const open = await getOpenEvents(circle.id);
  const hostIds = [...new Set(open.map((e) => e.organizerId))];
  const hostCircleIds = [...new Set(open.flatMap((e) => (e.hostCircleId ? [e.hostCircleId] : [])))];
  const [hosts, hostCircles] = await Promise.all([
    hostIds.length > 0 ? db.select({ id: members.id, name: members.name }).from(members).where(inArray(members.id, hostIds)) : [],
    hostCircleIds.length > 0 ? db.select({ id: circles.id, name: circles.name }).from(circles).where(inArray(circles.id, hostCircleIds)) : [],
  ]);
  const hostName = new Map(hosts.map((m) => [m.id, m.name]));
  const hostCircleName = new Map(hostCircles.map((c) => [c.id, c.name]));

  return {
    circleId: circle.id,
    circleName: circle.name,
    isCity: circle.parentId === null,
    events: open.map((e) => ({
      id: e.id,
      title: e.title,
      date: e.date,
      start: e.start,
      end: e.end,
      location: e.location,
      hostName: hostName.get(e.organizerId) ?? "A neighbor",
      hostCircleName: e.hostCircleId ? (hostCircleName.get(e.hostCircleId) ?? null) : null,
      going: e.rsvps.length + (e.guests?.length ?? 0),
    })),
  };
}
