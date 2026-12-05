"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyIcon, UsersIcon } from "@heroicons/react/24/outline";
import { Button, Eyebrow, FloatingActionButton, Input, Label, Modal, OfflineBanner, useToast, MastheadGlow } from "@/components/shared";
import { requestLoginCode, verifyLoginCode } from "@/lib/auth";
import { InstallPrompt } from "./install-prompt";
import { EMAIL_SHAPE } from "@/lib/applications.util";
import { passkeyPromptKey, promptAnswered } from "@/lib/home-prompts";
import { deviceCanHoldPasskey, PASSKEY_UNUSED, passkeysSupported, signInWithPasskey } from "@/lib/passkey-client";
import type { Member } from "@/lib/types";

type Step = "email" | "code";

const noSubscribe = () => () => {};

interface WelcomePageProps {
  // members with an email, handed in by the server (this page is outside
  // AppStateProvider, so it can't read the roster from app state); empty in
  // production, which hides the demo-accounts button
  demoMembers: Member[];
}

/* The unauthenticated welcome page — passwordless email + one-time-code
   login. The code is emailed; outside production requestLoginCode() also
   hands it straight back, shown here as an explicit "dev mode" hint; the
   Server Actions themselves never navigate (matching this app's existing
   convention that mutators are pure state, callers do the routing) — this
   form calls router.push() itself once verifyLoginCode() succeeds.

   The floating "Demo accounts" button is dev/demo scaffolding, not a real
   product feature — it exists so someone showing the app off knows which
   emails are actually signed-in-able, since there's no real account list to
   check against yet. */
export function WelcomePage({ demoMembers: demoMembersProp }: WelcomePageProps) {
  const router = useRouter();
  const { showToast } = useToast();
  // only members with an email can actually be signed in as — see lib/db/members.ts's getMemberByEmail
  const demoMembers = [...demoMembersProp].sort((a, b) => a.name.localeCompare(b.name));
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const emailValid = EMAIL_SHAPE.test(email.trim());
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  // only the browser knows, so the server renders without the button
  const canUsePasskey = useSyncExternalStore(noSubscribe, passkeysSupported, () => false);

  async function handlePasskey() {
    if (busy) return;
    setBusy(true);
    const outcome = await signInWithPasskey();
    if (outcome.status === "done") return router.push("/home");
    setBusy(false);
    if (outcome.status === "failed") showToast({ tone: "error", title: "Couldn't sign in", message: outcome.error });
    if (outcome.status === "cancelled") showToast({ tone: "info", title: "Not signed in", message: PASSKEY_UNUSED });
  }

  async function handleSendCode(e: FormEvent) {
    e.preventDefault();
    if (!emailValid || busy) return;
    setBusy(true);
    const result = await requestLoginCode(email);
    setBusy(false);
    if (!result.ok) {
      showToast({ tone: "error", title: "Couldn't send a code", message: result.error });
      return;
    }
    setDevCode(result.code || null);
    setStep("code");
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    // asked before signing in, so nothing is waited on afterwards, while this
    // page's own redirect to /home is on its way
    const canHoldPasskey = await deviceCanHoldPasskey();
    const result = await verifyLoginCode(email, code).catch(() => ({ ok: false, error: "Check your connection and try again.", memberId: undefined }));
    if (!result.ok) {
      setBusy(false);
      showToast({ tone: "error", title: "Couldn't verify that code", message: result.error });
      return;
    }
    if (canHoldPasskey && result.memberId !== undefined && !promptAnswered(passkeyPromptKey(result.memberId))) {
      // a full load, which that redirect can't overtake as it could a
      // client-side navigation
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/passkey");
      return;
    }
    router.push("/home");
  }

  function useDifferentEmail() {
    setStep("email");
    setCode("");
    setDevCode(null);
  }

  function selectDemoMember(m: Member) {
    setEmail(m.email || "");
    setCode("");
    setDevCode(null);
    setStep("email");
    setDemoOpen(false);
  }

  return (
    <div className="relative isolate flex min-h-dvh [--top-bar-height:0px] items-center justify-center overflow-x-clip bg-page px-6 py-16">
      <MastheadGlow tall />
      <OfflineBanner className="fixed inset-x-0 top-0 z-50 pt-[calc(0.5rem+env(safe-area-inset-top))]" />
      {/* from 960px the wordmark and the app's line are on the left, the sign-in on the right */}
      <div className="w-full max-w-md min-[960px]:grid min-[960px]:max-w-5xl min-[960px]:grid-cols-2 min-[960px]:items-center min-[960px]:gap-x-24">
        <div className="pt-5">
          <Eyebrow className="text-soft">Welcome to</Eyebrow>
          <h1 className="mt-3 font-sans text-hero font-extrabold tracking-[-0.04em] leading-[0.9] min-[960px]:text-[104px]">
            Circles
          </h1>
          <p className="mt-4 mb-7 font-serif text-lg leading-normal text-body">
            Sign in with your email to connect with your community.
          </p>
        </div>

        <div>
        {step === "email" ? (
          <form onSubmit={handleSendCode} className="border border-ink bg-paper p-5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@duck.com"
              autoComplete="email"
              enterKeyHint="send"
              autoFocus
              required
            />
            <Button type="submit" disabled={busy || !emailValid} className="mt-4 w-full">
              {busy ? "Sending…" : "Send code"}
            </Button>
            {canUsePasskey && (
              <>
                {/* a way in of its own, which needs no email */}
                <div className="my-4 flex items-center gap-3 font-sans text-label font-bold tracking-caps text-soft uppercase">
                  <span aria-hidden className="h-px flex-1 bg-faint" />
                  or
                  <span aria-hidden className="h-px flex-1 bg-faint" />
                </div>
                <Button variant="secondary" disabled={busy} onClick={handlePasskey} className="w-full">
                  <KeyIcon className="size-4" aria-hidden />
                  Sign in with a passkey
                </Button>
              </>
            )}
          </form>
        ) : (
          <form onSubmit={handleVerify} className="border border-ink bg-paper p-5">
            <p className="mb-4 font-serif text-sm text-soft">
              We sent a code to <strong className="text-ink">{email}</strong>.
            </p>
            {devCode && (
              <div className="mb-4 border border-dashed border-soft px-3 py-3 font-sans text-sm text-soft">
                Dev mode — here&apos;s your code (production only emails it):{" "}
                <strong className="tracking-[0.08em] text-ink">{devCode}</strong>
              </div>
            )}
            <Label htmlFor="code">One-time code</Label>
            <Input
              id="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="tracking-[0.2em]"
              autoFocus
              inputMode="numeric"
              // iOS offers the emailed code above the keyboard
              autoComplete="one-time-code"
              enterKeyHint="go"
              required
            />
            <Button type="submit" disabled={busy || code.trim().length !== 6} className="mt-4 w-full">
              {busy ? "Verifying…" : "Verify"}
            </Button>
            <Button type="button" variant="secondary" onClick={useDifferentEmail} className="mt-3 w-full">
              Use a different email
            </Button>
          </form>
        )}

        {step === "email" && (
          <p className="mt-6 font-serif text-base text-soft">
            New to Circles?{" "}
            <Link href="/join" className="font-sans text-sm font-bold text-ink underline underline-offset-2">Join</Link>
          </p>
        )}

        <InstallPrompt />
        </div>
      </div>

      {demoMembers.length > 0 && (
        // outside the app, so it places itself: the bottom-right corner, clear
        // of the home indicator
        <FloatingActionButton
          onClick={() => setDemoOpen(true)}
          label="Demo accounts"
          icon={UsersIcon}
          className="fixed right-6 bottom-[calc(24px+env(safe-area-inset-bottom))] z-40"
        />
      )}

      {demoOpen && (
        <Modal onClose={() => setDemoOpen(false)} className="max-w-110" title="Demo accounts">
          <p className="border-b border-faint px-5 py-3 font-serif text-sm text-soft">Tap a name to fill in their email.</p>
          <div className="max-h-[60vh] overflow-y-auto">
            {demoMembers.map((m) => (
              <button
                key={m.id}
                onClick={() => selectDemoMember(m)}
                className="ink-press flex w-full items-baseline justify-between gap-3 border-b border-faint bg-paper cursor-pointer px-5 py-3 text-left"
              >
                <span className="font-sans text-sm font-bold whitespace-nowrap">{m.name}</span>
                <span className="overflow-hidden font-serif text-sm text-ellipsis text-soft">{m.email}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
