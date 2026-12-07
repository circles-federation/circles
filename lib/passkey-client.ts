import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { addPasskey, passkeyCreationOptions, passkeySignInOptions, verifyPasskeySignIn } from "./auth";
import { markPromptAnswered, passkeyPromptKey } from "./home-prompts";
import { passkeyName } from "./passkeys.util";

/* The browser's side of passkeys, and the only file that imports
   "@simplewebauthn/browser". A device that has made or used one is remembered
   (passkeyPromptKey), so it isn't offered one again. */

export type PasskeyOutcome =
  | { status: "done"; memberId?: number }
  // the device already holds one for this account
  | { status: "exists" }
  // the device's prompt was closed, timed out or never opened: browsers don't
  // say which
  | { status: "cancelled" }
  | { status: "failed"; error: string };

export const PASSKEY_UNUSED = "Your passkey wasn’t used. Try again when you’re ready.";

export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

// whether this device can hold one itself, unlocked by face, fingerprint or PIN:
// only then is it worth offering one unasked
export async function deviceCanHoldPasskey(): Promise<boolean> {
  return browserSupportsWebAuthn() && (await platformAuthenticatorIsAvailable().catch(() => false));
}

const errorName = (err: unknown) => (err instanceof Error ? err.name : "");

export async function createPasskey(memberId: number): Promise<PasskeyOutcome> {
  try {
    const asked = await passkeyCreationOptions();
    if (!asked.options) return { status: "failed", error: asked.error ?? "Try again." };
    const response = await startRegistration({ optionsJSON: asked.options });
    const saved = await addPasskey(response, passkeyName(navigator.userAgent));
    if (!saved.ok) return { status: "failed", error: saved.error ?? "Try again." };
  } catch (err) {
    if (errorName(err) === "NotAllowedError" || errorName(err) === "AbortError") return { status: "cancelled" };
    if (errorName(err) === "InvalidStateError") {
      markPromptAnswered(passkeyPromptKey(memberId));
      return { status: "exists" };
    }
    console.error("Couldn't create a passkey:", err);
    return { status: "failed", error: "We couldn't create your passkey. Try again." };
  }
  markPromptAnswered(passkeyPromptKey(memberId));
  return { status: "done", memberId };
}

export async function signInWithPasskey(): Promise<PasskeyOutcome> {
  try {
    const asked = await passkeySignInOptions();
    if (!asked.options) return { status: "failed", error: asked.error ?? "Try again." };
    const response = await startAuthentication({ optionsJSON: asked.options });
    const result = await verifyPasskeySignIn(response);
    if (!result.ok) return { status: "failed", error: result.error ?? "Try again." };
    // a phone's passkey, used on a computer by QR code, leaves the computer without one
    if (result.memberId !== undefined && response.authenticatorAttachment === "platform") markPromptAnswered(passkeyPromptKey(result.memberId));
    return { status: "done", memberId: result.memberId };
  } catch (err) {
    if (errorName(err) === "NotAllowedError" || errorName(err) === "AbortError") return { status: "cancelled" };
    console.error("Couldn't sign in with a passkey:", err);
    return { status: "failed", error: "Use an emailed code instead." };
  }
}
