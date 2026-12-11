import { createHmac, timingSafeEqual } from "node:crypto";

/* Proof that this browser confirmed a guest RSVP's address. The RSVP's id
   alone can't be that proof, because it's in the links of the guest's emails,
   which get forwarded; so on confirming, the browser is also given the id
   signed with the server's secret, in a cookie no email ever carries. */
export const GUEST_PROOF_COOKIE = "guest_proofs";

const sign = (id: string, secret: string) => createHmac("sha256", secret).update(`guest-rsvp:${id}`).digest("base64url");

export function guestProof(id: string): string | null {
  const secret = process.env.BETTER_AUTH_SECRET;
  return secret ? `${id}.${sign(id, secret)}` : null;
}

// the ids a cookie really proves, in its order
export function provenGuestIds(cookie: string | undefined): string[] {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || !cookie) return [];
  return cookie.split(",").flatMap((entry) => {
    const [id, signature] = entry.split(".");
    if (!id || !signature) return [];
    const given = Buffer.from(signature);
    const expected = Buffer.from(sign(id, secret));
    return given.length === expected.length && timingSafeEqual(given, expected) ? [id] : [];
  });
}
