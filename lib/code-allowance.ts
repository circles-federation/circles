import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { takeCodeAllowance } from "@/lib/db/guest-rsvps";

/* Count a request for an emailed code from a public form (a guest's RSVP,
   or their message to a circle) against its connection's hourly allowance
   (see takeCodeAllowance), shared by every such form. Keyed by a hash of the
   IP address the proxy reports, so the address itself isn't kept. With none
   to go by (local development) there's nothing to limit by. Kept out of the
   "use server" files, which may only export actions. */
export async function takeAllowance(): Promise<void> {
  const key = await connectionKey();
  if (key) await takeCodeAllowance(key);
}

// a passkey sign-in sends nothing, but each one started is kept for a few
// minutes: counted apart from the codes, and far more loosely, since many
// people may share a connection
const PASSKEY_STARTS_PER_HOUR = 60;

export async function takePasskeyAllowance(): Promise<void> {
  const key = await connectionKey("passkey");
  if (key) await takeCodeAllowance(key, PASSKEY_STARTS_PER_HOUR);
}

async function connectionKey(bucket = ""): Promise<string | null> {
  const h = await headers();
  // the last entry of x-forwarded-for is the one our own proxy added; the first is whatever the client sent
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return ip ? createHash("sha256").update(`${ip}|${process.env.BETTER_AUTH_SECRET ?? ""}${bucket}`).digest("hex") : null;
}
