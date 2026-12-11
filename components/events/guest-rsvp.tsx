"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { DeclineDialog, DeclineMessageField } from "./decline-dialog";
import { RsvpMenu } from "./rsvp-menu";
import { Button, ButtonLink, ConfirmModal, Input, Label, Modal } from "@/components/shared";
import { cancelGuestRsvpAction, confirmGuestRsvpAction, peekGuestRsvpAction, resendGuestRsvpCodeAction, setGuestAnswerAction, startGuestRsvpAction } from "@/lib/guest-rsvp";
import { GUEST_NAME_MAX, parseGuestConfirm, type GuestCodeProblem } from "@/lib/guest-rsvp.util";

type Step = "form" | "code" | "link" | "done";

// where the emailed link's dialog is: ready to confirm, unable to (see
// GuestCodeProblem), unread because the server couldn't be, or sent a new email
type LinkState = "ready" | GuestCodeProblem | "unread" | "resent";

// takes the emailed link's code out of the address bar, once it's been dealt with
function dropConfirmHash() {
  // null, not the current state: Next passes its own state straight through
  // without noticing the new URL, and its next refresh would put the code back
  if (parseGuestConfirm(window.location.hash)) window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

// what a call that never got there comes back as
const UNREACHABLE: { ok: false; error: string; why?: GuestCodeProblem } = { ok: false, error: "Couldn't reach the server — try again." };

export interface GuestAnswered {
  id: string;
  name: string;
  declined: boolean;
  message: string | null;
}

interface GuestRsvpProps {
  token: string;
  // this browser's confirmed RSVP, if it has one
  guest: GuestAnswered | null;
  // whose details the form starts with
  prefill?: { name: string; email: string } | null;
  // a member RSVPing as a guest, who has no need to be asked to join
  signedIn?: boolean;
  // who'll read a note left with "can't go", finishing "Only … will see it."
  readers: string;
}

/* The public event page's RSVP: the same menu as a member's (Going, Can't go),
   and the dialog it opens that asks for a name and an email address (and, if
   they can't go, an optional note), checks the address with an emailed code,
   and ends with the way into Circles (applying). The email's link comes back
   here and opens the dialog ready to confirm with one press. Once this browser has
   answered, the button says how, and can change it with no new code, or take
   it back. */
export function GuestRsvp({ token, guest, prefill = null, signedIn = false, readers }: GuestRsvpProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // the answer the dialog is sending, and the note that goes with a "can't go"
  const [declined, setDeclined] = useState(false);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState(prefill?.name ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  // names the emailed code until it's entered, which is when the RSVP's id comes back
  const [handle, setHandle] = useState("");
  const [id, setId] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const [link, setLink] = useState<LinkState>("ready");
  useEffect(() => {
    const emailed = parseGuestConfirm(window.location.hash);
    if (!emailed) return;
    let stale = false;
    peekGuestRsvpAction(token, emailed.handle, emailed.code)
      .catch(() => UNREACHABLE)
      .then((result) => {
        if (stale) return;
        setHandle(emailed.handle);
        if (result.ok) {
          setCode(emailed.code);
          setName(result.name);
          setDeclined(result.declined);
          setMessage(result.message ?? "");
        }
        setLink(result.ok ? "ready" : (result.why ?? "unread"));
        setError(result.ok ? null : result.error);
        setStep("link");
        setOpen(true);
      });
    return () => {
      stale = true;
    };
  }, [token]);

  function close() {
    setOpen(false);
    // an unread link stays in the address bar, so a reload can try it again
    if (step === "link" && link === "unread") return;
    dropConfirmHash();
    // the page's list and button now show the RSVP, which may also have been
    // confirmed from the emailed link in another tab
    if (step !== "form") router.refresh();
  }

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await startGuestRsvpAction(token, name, email, { declined, message }).catch(() => UNREACHABLE);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    if (result.confirmed) {
      setId(result.confirmed);
      setStep("done");
      return;
    }
    setHandle(result.handle);
    setDevCode(result.code ?? null);
    setStep("code");
  }

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await confirmGuestRsvpAction(handle, code).catch(() => UNREACHABLE);
    setBusy(false);
    if (!result.ok) {
      if (result.why) setLink(result.why);
      return setError(result.error);
    }
    setId(result.id);
    setStep("done");
    dropConfirmHash();
  }

  async function handleResend() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await resendGuestRsvpCodeAction(token, handle).catch(() => UNREACHABLE);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setDevCode(result.code ?? null);
    if (step === "link") setLink("resent");
  }

  function ask(cantGo: boolean) {
    setDeclined(cantGo);
    setStep("form");
    setCode("");
    setError(null);
    setOpen(true);
    dropConfirmHash();
  }

  async function change(answer: { declined: boolean; message?: string }): Promise<string | null> {
    if (!guest) return null;
    const result = await setGuestAnswerAction(token, guest.id, answer).catch(() => UNREACHABLE);
    if (!result.ok) return result.error;
    router.refresh();
    return null;
  }

  async function handleCancel() {
    if (!guest || busy) return;
    setBusy(true);
    const result = await cancelGuestRsvpAction(guest.id).catch(() => UNREACHABLE);
    setBusy(false);
    if (result.ok) router.refresh();
    else setError(result.error);
  }

  return (
    <div>
      {guest ? (
        <RsvpMenu
          answer={guest.declined ? "declined" : "going"}
          labels={{ going: "You’re going", declined: "You can’t go" }}
          onGoing={async () => {
            setError(null);
            setError(await change({ declined: false }));
          }}
          onDecline={() => setEditing(true)}
          onClear={() => setConfirmingCancel(true)}
        />
      ) : (
        <RsvpMenu answer={null} onGoing={() => ask(false)} onDecline={() => ask(true)} onClear={() => {}} />
      )}
      {error && !open && <p className="mt-2 font-sans text-xs font-bold text-danger">{error}</p>}

      {confirmingCancel && (
        <ConfirmModal
          title="Clear your answer?"
          message="Your name comes off the event. You can RSVP again any time before it."
          confirmLabel="Clear answer"
          cancelLabel="Keep it"
          onCancel={() => setConfirmingCancel(false)}
          onConfirm={() => {
            setConfirmingCancel(false);
            handleCancel();
          }}
        />
      )}

      {editing && guest && (
        <DeclineDialog initialMessage={guest.message ?? ""} editing={guest.declined} readers={readers} onClose={() => setEditing(false)} onSave={(note) => change({ declined: true, message: note })} />
      )}

      {open && (
        <Modal onClose={close} className="max-w-110" title={declined ? (step === "done" ? "You can’t go" : "Can’t go") : step === "done" ? "You’re going" : "RSVP"}>
          <div className="px-6 pt-2 pb-6">
            {step === "form" && (
              <form onSubmit={handleStart}>
                <p className="mb-4 font-serif text-base leading-normal text-body">No account needed. We&apos;ll email you a link to check the address is yours.</p>
                <p className="mb-4 font-serif text-sm leading-normal text-soft">
                  {declined ? "Members who can see this event will see your first name." : "Your first name will show on the list of who\u2019s going."} Your email is shown to no one. See the{" "}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2">
                    privacy notes
                  </a>
                  .
                </p>
                <Label htmlFor="guest-name">Your name</Label>
                <Input id="guest-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={GUEST_NAME_MAX} autoComplete="name" autoFocus />
                <Label htmlFor="guest-email" className="mt-4 block">
                  Email
                </Label>
                <Input id="guest-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" />
                {declined && (
                  <div className="mt-4">
                    <DeclineMessageField value={message} onChange={setMessage} readers={readers} />
                  </div>
                )}
                {error && <p className="mt-3 font-sans text-xs font-bold text-danger">{error}</p>}
                <Button type="submit" disabled={busy || !name.trim() || !email.trim()} className="mt-5 w-full">
                  {busy ? "Sending…" : "Send email"}
                </Button>
              </form>
            )}

            {step === "code" && (
              <form onSubmit={handleConfirm}>
                <p className="mb-4 font-serif text-base leading-normal text-body">
                  We emailed <strong className="text-ink">{email.trim()}</strong>. Tap the link there, or enter the code.
                </p>
                {devCode && (
                  <div className="mb-4 border border-dashed border-soft px-3 py-3 font-sans text-sm text-soft">
                    Dev mode — here&apos;s your code (production only emails it): <strong className="tracking-[0.08em] text-ink">{devCode}</strong>
                  </div>
                )}
                <Label htmlFor="guest-code">Code</Label>
                <Input
                  id="guest-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  className="tracking-[0.2em]"
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="go"
                />
                {error && <p className="mt-3 font-sans text-xs font-bold text-danger">{error}</p>}
                <Button type="submit" disabled={busy || code.trim().length !== 6} className="mt-5 w-full">
                  {busy ? "Checking…" : declined ? "Send" : "RSVP"}
                </Button>
                <Button type="button" variant="secondary" onClick={handleResend} disabled={busy} className="mt-3 w-full">
                  Send a new code
                </Button>
              </form>
            )}

            {step === "link" && (
              <form onSubmit={handleConfirm}>
                {link === "ready" && (
                  <>
                    <p className="mb-4 font-serif text-base leading-normal text-body">
                      {declined ? "Say you can\u2019t go" : "RSVP"} as <strong className="text-ink">{name}</strong>?
                    </p>
                    {declined && message && (
                      <>
                        <p className="mb-1 font-serif text-sm text-soft">With this note to {readers}:</p>
                        <blockquote className="mb-4 bg-wash px-3 py-2 font-serif text-base break-words whitespace-pre-wrap text-body">{message}</blockquote>
                      </>
                    )}
                  </>
                )}
                {link === "resent" && <p className="font-serif text-base leading-normal text-body">We sent you a new email. Tap the link in it.</p>}
                {error && link !== "resent" && <p className="font-sans text-xs font-bold text-danger">{error}</p>}
                {link === "ready" && (
                  <Button type="submit" disabled={busy} className="mt-3 w-full">
                    {busy ? "Checking…" : declined ? "Send my answer" : "Confirm RSVP"}
                  </Button>
                )}
                {link === "renewable" && (
                  <Button type="button" onClick={handleResend} disabled={busy} className="mt-3 w-full">
                    Send a new one
                  </Button>
                )}
                {link === "spent" && !guest && (
                  <Button type="button" onClick={() => ask(false)} className="mt-3 w-full">
                    RSVP again
                  </Button>
                )}
                {link === "unread" && (
                  <Button type="button" onClick={() => window.location.reload()} className="mt-3 w-full">
                    Try again
                  </Button>
                )}
              </form>
            )}

            {step === "done" && (
              <div className="flex flex-col items-center text-center">
                <div className={clsx("flex size-28 items-center justify-center rounded-full", declined ? "bg-soft" : "bg-leaf")} role="img" aria-label="Confirmed">
                  {declined ? <XMarkIcon className="size-16 text-paper" strokeWidth={3} aria-hidden /> : <CheckIcon className="size-16 text-paper" strokeWidth={3} aria-hidden />}
                </div>
                <p className="mt-5 font-sans text-lg font-bold">
                  {declined ? "Thanks for letting us know" : "You’re going"}, {name.trim().split(/\s+/)[0]}.
                </p>
                <p className="mt-1 font-serif text-base text-soft">{declined ? "Your answer is sent." : "Your name is on the list."}</p>
                {!signedIn && (
                  <ButtonLink href={`/join?guest=${id}`} className="mt-6 w-full justify-center text-center">
                    Join Circles
                  </ButtonLink>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
