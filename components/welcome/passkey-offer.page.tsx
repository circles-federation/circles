"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyIcon } from "@heroicons/react/24/outline";
import { Button, MastheadGlow, useToast } from "@/components/shared";
import { markPromptAnswered, passkeyPromptKey } from "@/lib/home-prompts";
import { createPasskey, PASSKEY_UNUSED } from "@/lib/passkey-client";

const POINTS = [
  "No password to remember, and no waiting for a code.",
  "Your face, fingerprint or PIN never leaves your device.",
  "Only do this on a phone or computer that’s yours.",
];

/* Offered once per device, right after signing in with an emailed code: a
   screen of its own, outside the app, explaining a passkey to someone who has
   never heard of one. Not now is remembered; Settings → Passkeys adds one
   later. */
export function PasskeyOfferPage({ memberId }: { memberId: number }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);

  async function handleCreate() {
    setBusy(true);
    const outcome = await createPasskey(memberId);
    setBusy(false);
    if (outcome.status === "done" || outcome.status === "exists") setCreated(true);
    if (outcome.status === "cancelled") showToast({ tone: "info", title: "No passkey yet", message: PASSKEY_UNUSED });
    if (outcome.status === "failed") showToast({ tone: "error", title: "No passkey yet", message: outcome.error });
  }

  function notNow() {
    markPromptAnswered(passkeyPromptKey(memberId));
    router.replace("/home");
  }

  return (
    <main className="relative isolate flex min-h-dvh [--top-bar-height:0px] items-center justify-center overflow-x-clip bg-page px-6 pt-[calc(3rem+env(safe-area-inset-top))] pb-[calc(3rem+env(safe-area-inset-bottom))]">
      <MastheadGlow tall />
      <div className="w-full max-w-md text-center">
        <div className="mx-auto flex size-40 items-center justify-center border border-ink bg-key text-on-action">
          <KeyIcon className="size-24" strokeWidth={1.25} aria-hidden />
        </div>
        <h1 className="mt-8 font-sans text-title leading-none font-extrabold tracking-display">
          {created ? "You’re all set" : "Get a passkey"}
        </h1>
        {created ? (
          <>
            <p className="mt-4 font-serif text-lg leading-normal text-body">
              Next time, tap <strong>Sign in with a passkey</strong>.
            </p>
            <Button onClick={() => router.replace("/home")} className="mt-8 w-full">
              Continue
            </Button>
          </>
        ) : (
          <>
            <p className="mt-4 font-serif text-lg leading-normal text-body">
              A passkey lets you sign in to Circles the same way you unlock this device: with your face, fingerprint or PIN.
            </p>
            <ul className="mt-6 border-t border-ink text-left">
              {POINTS.map((point) => (
                <li key={point} className="border-b border-faint py-3 font-sans text-sm last:border-b-ink">
                  {point}
                </li>
              ))}
            </ul>
            <Button disabled={busy} onClick={handleCreate} className="mt-8 w-full">
              {busy ? "Waiting for your device…" : "Create a passkey"}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={notNow} className="mt-3 w-full">
              Not now
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
