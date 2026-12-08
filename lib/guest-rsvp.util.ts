import { EMAIL_SHAPE } from "@/lib/applications.util";

// the cookie that remembers a browser's confirmed guest RSVPs (lib/guest-rsvp.ts):
// their ids, comma-separated. Kept out of the "use server" file, which may only
// export actions.
export const GUEST_COOKIE = "guest_rsvps";

export function guestIdsFrom(value: string | undefined): string[] {
  return (value ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/.test(id));
}

export const GUEST_NAME_MAX = 60;

// shared by the dialog (instant feedback) and the server (the real check)
export function validateGuest(name: string, email: string): string | null {
  if (!name.trim()) return "Enter your name.";
  if (name.trim().length > GUEST_NAME_MAX) return `Keep your name under ${GUEST_NAME_MAX} characters.`;
  if (!EMAIL_SHAPE.test(email.trim())) return "Enter an email address, like you@example.com.";
  return null;
}

// why a code can't be used: it's gone (used, or replaced by a newer one), or
// it's still waiting and a new one can be sent for the same answer
export type GuestCodeProblem = "spent" | "renewable";

/* The emailed link that confirms an RSVP (/e/[token]#confirm=…) carries the
   same handle and code the dialog would send. After the "#", so neither reaches
   a server log. */
export const guestConfirmHash = (handle: string, code: string) => `#confirm=${handle}.${code}`;

export function parseGuestConfirm(hash: string): { handle: string; code: string } | null {
  const [, handle, code] = /^#confirm=([0-9a-f-]{36})\.(\d{6})$/.exec(hash) ?? [];
  return handle && code ? { handle, code } : null;
}
