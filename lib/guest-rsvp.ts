"use server";

import { cookies } from "next/headers";
import { after } from "next/server";
import { cancelGuestRsvp, confirmGuestRsvp, confirmRememberedGuest, GUEST_CODE_MINUTES, GuestRsvpError, peekGuestRsvp, renewGuestCode, setGuestAnswer, startGuestRsvp, stopGuestEmails, type GuestAnswer } from "@/lib/db/guest-rsvps";
import { getCurrentUserId } from "@/lib/session";
import { takeAllowance } from "@/lib/code-allowance";
import { GUEST_PROOF_COOKIE, guestProof, provenGuestIds } from "@/lib/guest-proof";
import { sendEmail } from "@/lib/email";
import { guestRsvpCodeEmail } from "@/lib/email/templates.util";
import { GUEST_COOKIE, guestConfirmHash, guestIdsFrom, validateGuest, type GuestCodeProblem } from "@/lib/guest-rsvp.util";
import { deliverEventNotifications } from "@/lib/notify";

/* The Server Actions the public event page (/e/[token]) calls to RSVP without
   an account — no session. Like lib/apply.ts, a result object rather than a
   throw, and the emailed code comes back to the browser only outside
   production, as the dialog's "dev mode" hint. A confirmed RSVP is remembered
   in a cookie holding its (unguessable) id, which is also what lets the guest
   change it or take it back, so the id is only given out once a code has been
   entered; before that the RSVP goes by a handle. */

type Failure = { ok: false; error: string; why?: GuestCodeProblem };
type Result<T = object> = ({ ok: true } & T) | Failure;

const devCode = (code: string) => (process.env.NODE_ENV === "production" ? {} : { code });

const appUrl = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

// what startGuestRsvp and renewGuestCode hand back to be emailed
interface Sending {
  email: string;
  code: string;
  eventTitle: string;
  declined: boolean;
}

async function sendCode(token: string, handle: string, { email, code, eventTitle, declined }: Sending): Promise<string | null> {
  try {
    const url = `${appUrl}/e/${encodeURIComponent(token)}${guestConfirmHash(handle, code)}`;
    await sendEmail({ to: email, ...guestRsvpCodeEmail(code, GUEST_CODE_MINUTES, eventTitle, url, declined) });
    return null;
  } catch (err) {
    console.error("Couldn't send an RSVP code:", err);
    return "We couldn't email you a code — check the address, or try again in a moment.";
  }
}

function failure(err: unknown, what: string): Failure {
  if (err instanceof GuestRsvpError) return { ok: false, error: err.message, why: err.why };
  console.error(`Couldn't ${what}:`, err);
  return { ok: false, error: "Something went wrong — try again in a moment." };
}

// this browser keeps the ids of the RSVPs it has confirmed, newest first, and
// the signed proof of each, which is what lets its next RSVP skip the code
async function remember(id: string): Promise<void> {
  const jar = await cookies();
  const options = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 365, path: "/" } as const;
  const ids = [id, ...guestIdsFrom(jar.get(GUEST_COOKIE)?.value).filter((x) => x !== id)].slice(0, 20);
  jar.set(GUEST_COOKIE, ids.join(","), options);
  const proof = guestProof(id);
  if (!proof) return;
  const others = (jar.get(GUEST_PROOF_COOKIE)?.value ?? "").split(",").filter((x) => x && !x.startsWith(`${id}.`));
  jar.set(GUEST_PROOF_COOKIE, [proof, ...others].slice(0, 20).join(","), options);
}

// `confirmed` is the RSVP's id when this browser had already confirmed the address, so no code is sent
export async function startGuestRsvpAction(token: string, name: string, email: string, answer: GuestAnswer): Promise<Result<{ handle: string; code?: string; confirmed?: string }>> {
  try {
    // a mistyped form doesn't spend the allowance
    const problem = validateGuest(name, email);
    if (problem) return { ok: false, error: problem };
    // before the allowance, which is for emailing codes, and this sends none
    const proven = provenGuestIds((await cookies()).get(GUEST_PROOF_COOKIE)?.value);
    const confirmed = await confirmRememberedGuest(token, name, email, answer, proven);
    if (confirmed) {
      await remember(confirmed);
      after(() => deliverEventNotifications());
      return { ok: true, handle: "", confirmed };
    }
    await takeAllowance();
    const started = await startGuestRsvp(token, name, email, answer, await getCurrentUserId());
    const failed = await sendCode(token, started.handle, started);
    return failed ? { ok: false, error: failed } : { ok: true, handle: started.handle, ...devCode(started.code) };
  } catch (err) {
    return failure(err, "start a guest RSVP");
  }
}

export async function resendGuestRsvpCodeAction(token: string, handle: string): Promise<Result<{ code?: string }>> {
  try {
    await takeAllowance();
    const renewed = await renewGuestCode(token, handle);
    const failed = await sendCode(token, handle, renewed);
    return failed ? { ok: false, error: failed } : { ok: true, ...devCode(renewed.code) };
  } catch (err) {
    return failure(err, "resend a guest RSVP code");
  }
}

// opening the emailed link only reads; confirming takes a press
export async function peekGuestRsvpAction(token: string, handle: string, code: string): Promise<Result<{ name: string; declined: boolean; message: string | null }>> {
  try {
    return { ok: true, ...(await peekGuestRsvp(token, handle, code)) };
  } catch (err) {
    return failure(err, "read a guest RSVP");
  }
}

export async function confirmGuestRsvpAction(handle: string, code: string): Promise<Result<{ id: string }>> {
  try {
    const id = await confirmGuestRsvp(handle, code);
    await remember(id);
    // their confirmation email is queued; send it once the response is out
    after(() => deliverEventNotifications());
    return { ok: true, id };
  } catch (err) {
    return failure(err, "confirm a guest RSVP");
  }
}

// changing the answer of an RSVP this browser holds the id of
export async function setGuestAnswerAction(token: string, id: string, answer: GuestAnswer): Promise<Result> {
  try {
    const jar = await cookies();
    if (!guestIdsFrom(jar.get(GUEST_COOKIE)?.value).includes(id)) return { ok: false, error: "That RSVP isn't from this browser." };
    await setGuestAnswer(token, id, answer);
    after(() => deliverEventNotifications());
    return { ok: true };
  } catch (err) {
    return failure(err, "change a guest RSVP");
  }
}

// only an RSVP this browser holds the id of can be taken back
export async function cancelGuestRsvpAction(id: string): Promise<Result> {
  try {
    const jar = await cookies();
    const ids = guestIdsFrom(jar.get(GUEST_COOKIE)?.value);
    if (!ids.includes(id)) return { ok: false, error: "That RSVP isn't from this browser." };
    await cancelGuestRsvp(id);
    jar.set(GUEST_COOKIE, ids.filter((x) => x !== id).join(","), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 365, path: "/" });
    return { ok: true };
  } catch (err) {
    return failure(err, "cancel a guest RSVP");
  }
}

/* The two links at the foot of a guest's emails (/e/stop/[id]): the RSVP's id,
   which only they were sent, is what lets them act on it without a cookie. */
export async function stopGuestEmailsAction(id: string): Promise<Result> {
  try {
    await stopGuestEmails(id);
    return { ok: true };
  } catch (err) {
    return failure(err, "stop a guest's emails");
  }
}

export async function removeGuestRsvpAction(id: string): Promise<Result> {
  try {
    await cancelGuestRsvp(id);
    return { ok: true };
  } catch (err) {
    return failure(err, "remove a guest RSVP");
  }
}
