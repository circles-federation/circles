import { and, eq, isNull } from "drizzle-orm";
import { db } from "./client";
import { getEvent } from "./events";
import { eventShareLinks } from "./schema";
import { awaitingConsent, isMeeting } from "@/lib/governance.util";
import type { Event } from "@/lib/types";

/* What /e/<key> opens for someone without an account: a member's share link
   (its token) or, for an event that's open to the public, the event's own id,
   which its circle's public page links to. One key space, so the page, its
   preview and every guest RSVP step work the same either way. A link that was
   stopped, and an event that isn't public, open nothing; and what must never
   be shown to a stranger is refused here whatever the key: a meeting, and an
   event its circle hasn't consented to. `sharerId` is who invited the guest, if
   anyone: an open event has no one. */
export async function eventForKey(key: string): Promise<{ event: Event; sharerId: number | null } | null> {
  const [link] = await db.select().from(eventShareLinks).where(and(eq(eventShareLinks.token, key), isNull(eventShareLinks.revokedAt)));
  const event = await getEvent(link ? link.eventId : key);
  if (!event || isMeeting(event) || awaitingConsent(event)) return null;
  if (link) return { event, sharerId: link.memberId };
  // a cancelled open event closes its address; a share link keeps working, since guests were told of it that way
  return event.public && !event.cancelled ? { event, sharerId: null } : null;
}
