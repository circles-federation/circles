"use server";

import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import { headers } from "next/headers";
import { auth } from "@/lib/better-auth";
import { takePasskeyAllowance } from "@/lib/code-allowance";
import { UserFacingError } from "@/lib/db/errors";
import { getMemberByEmail } from "@/lib/db/members";
import { deleteOtherSubscriptions } from "@/lib/db/push";
import { sendEmail } from "@/lib/email";
import { loginCodeEmail } from "@/lib/email/templates.util";
import { PASSKEY_NAME_MAX } from "@/lib/passkeys.util";
import { getCurrentUserId } from "@/lib/session";

interface AuthResult {
  ok: boolean;
  error?: string;
}

interface RequestCodeResult extends AuthResult {
  // only ever set outside production — see requestLoginCode
  code?: string;
}

// one code per address per minute: the address is a member's real inbox, so
// without this anyone could flood it. In memory, so per server process — fine
// for a single instance; move it to the database if this ever scales out.
const RESEND_COOLDOWN_MS = 60_000;
const lastSent = new Map<string, number>();

/* Real auth now — Better Auth's email-otp plugin, see lib/better-auth.ts —
   wrapped behind this file's existing exports so no call site changes
   (welcome.page.tsx, app/(app)/layout.tsx via lib/session.ts). Better Auth
   creates and stores the code; requestLoginCode() reads it back out via
   auth.api.getVerificationOTP() (a Better Auth endpoint marked serverOnly —
   never exposed over HTTP) and emails it itself through lib/email, rather than
   from Better Auth's sendVerificationOTP hook, which swallows errors (see
   lib/better-auth.ts). Outside production the code is also returned so the
   welcome page can show it as an explicit "dev mode" hint; in production it
   is never returned to the browser, since the email is the whole proof of
   owning the address.

   getMemberByEmail() gates requestLoginCode() the same way it always did:
   Better Auth's own disableSignUp option silently no-ops (returns success)
   rather than erroring for an unrecognized email, specifically to avoid
   leaking which emails are registered — so this app-level check is what
   actually produces the "we don't recognize that email yet" message. */

export async function requestLoginCode(email: string): Promise<RequestCodeResult> {
  const member = await getMemberByEmail(email);
  if (!member) {
    return { ok: false, error: "We don't recognize that email yet." };
  }
  const key = email.trim().toLowerCase();
  const wait = RESEND_COOLDOWN_MS - (Date.now() - (lastSent.get(key) ?? 0));
  if (wait > 0) {
    return { ok: false, error: `A code was just sent — check your inbox, or try again in ${Math.ceil(wait / 1000)} seconds.` };
  }
  let otp: string | null;
  try {
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    ({ otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } }));
    if (!otp) throw new Error("no code was stored");
    await sendEmail({ to: email, ...loginCodeEmail(otp) });
  } catch (err) {
    console.error("Couldn't send a login code:", err);
    return { ok: false, error: "We couldn't send your code — try again in a moment." };
  }
  lastSent.set(key, Date.now());
  return process.env.NODE_ENV === "production" ? { ok: true } : { ok: true, code: otp };
}

// the member signed in, which what this device remembers about them is kept under
interface SignInResult extends AuthResult {
  memberId?: number;
}

export async function verifyLoginCode(email: string, code: string): Promise<SignInResult> {
  try {
    // the headers are how the session records the browser and address it was made from
    await auth.api.signInEmailOTP({ body: { email, otp: code.trim() }, headers: await headers() });
  } catch {
    // Better Auth uses the same INVALID_OTP error for a wrong code, an
    // expired one, and disableSignUp rejecting an unrecognized email — no
    // finer-grained reason to surface here than the mock had.
    return { ok: false, error: "That code doesn't match, or has expired — request a new one." };
  }
  return signedIn(email);
}

// the session's already made by now, so failing to look the member up mustn't
// read as failing to sign in
async function signedIn(email: string): Promise<SignInResult> {
  try {
    return { ok: true, memberId: (await getMemberByEmail(email))?.id };
  } catch (err) {
    console.error("Signed in, but couldn't look the member up:", err);
    return { ok: true };
  }
}

/* Passkeys. Each ceremony is two actions: one for the options the browser is
   asked with (whose challenge Better Auth remembers in a cookie), one to check
   what it answered (see lib/passkey-client.ts, the browser's side). */

export async function passkeyCreationOptions(): Promise<AuthResult & { options?: PublicKeyCredentialCreationOptionsJSON }> {
  try {
    const options = await auth.api.generatePasskeyRegistrationOptions({ headers: await headers() });
    return { ok: true, options };
  } catch (err) {
    return { ok: false, error: addPasskeyError(err) };
  }
}

export async function addPasskey(response: RegistrationResponseJSON, name: string): Promise<AuthResult> {
  try {
    await auth.api.verifyPasskeyRegistration({ body: { response, name: name.slice(0, PASSKEY_NAME_MAX) }, headers: await headers() });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: addPasskeyError(err) };
  }
}

// Better Auth adds a passkey only within a day of signing in, so someone who
// finds a signed-in device can't give themself a way back in
function addPasskeyError(err: unknown): string {
  if ((err as { body?: { code?: string } }).body?.code === "SESSION_NOT_FRESH") return "For your security, log out and sign in again first.";
  console.error("Couldn't add a passkey:", err);
  return "We couldn't create your passkey. Try again.";
}

export async function passkeySignInOptions(): Promise<AuthResult & { options?: PublicKeyCredentialRequestOptionsJSON }> {
  try {
    await takePasskeyAllowance();
    const options = await auth.api.generatePasskeyAuthenticationOptions({ headers: await headers() });
    return { ok: true, options };
  } catch (err) {
    if (err instanceof UserFacingError) return { ok: false, error: "Too many tries. Wait a little, or use an emailed code." };
    console.error("Couldn't start a passkey sign-in:", err);
    return { ok: false, error: "Try again, or use an emailed code." };
  }
}

// what Better Auth answers when it's the passkey, or its five-minute
// challenge, that's no good; anything else is our fault
const REFUSED_PASSKEY = ["PASSKEY_NOT_FOUND", "AUTHENTICATION_FAILED", "CHALLENGE_NOT_FOUND"];

export async function verifyPasskeySignIn(response: AuthenticationResponseJSON): Promise<SignInResult> {
  let email: string;
  try {
    ({ user: { email } } = await auth.api.verifyPasskeyAuthentication({ body: { response }, headers: await headers() }));
  } catch (err) {
    // a passkey removed in Settings is still offered by the device that holds it
    if (REFUSED_PASSKEY.includes((err as { body?: { code?: string } }).body?.code ?? "")) {
      return { ok: false, error: "That passkey didn't work. Use an emailed code instead." };
    }
    console.error("Couldn't sign in with a passkey:", err);
    return { ok: false, error: "We couldn't sign you in. Try again." };
  }
  return signedIn(email);
}

// Removing a passkey is what someone does about a lost device, so every other
// session ends with it, and other devices stop getting notifications.
// `thisDevice` is this one's push endpoint, if it has one.
export async function removePasskey(id: string, thisDevice: string | null): Promise<AuthResult> {
  const memberId = await getCurrentUserId();
  if (!memberId) return { ok: false, error: "Sign in again." };
  try {
    // the passkey goes last, so a failure leaves it listed to try again
    const h = await headers();
    await auth.api.revokeOtherSessions({ headers: h });
    await deleteOtherSubscriptions(memberId, thisDevice);
    // refuses a passkey that isn't the session's own
    await auth.api.deletePasskey({ body: { id }, headers: h });
    return { ok: true };
  } catch (err) {
    console.error("Couldn't remove a passkey:", err);
    return { ok: false, error: "We couldn't remove it. Try again." };
  }
}

export async function logout(): Promise<AuthResult> {
  await auth.api.signOut({ headers: await headers() });
  return { ok: true };
}
