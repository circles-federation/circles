"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { KeyIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Button, ConfirmModal, EmptyState, PageContainer, useToast } from "@/components/shared";
import { removePasskey } from "@/lib/auth";
import { createPasskey, PASSKEY_UNUSED, passkeysSupported } from "@/lib/passkey-client";
import { currentSubscription, pushSupported } from "@/lib/push-client";
import type { PasskeySummary } from "@/lib/types";

const noSubscribe = () => () => {};

const addedOn = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

interface PasskeySettingsPageProps {
  memberId: number;
  passkeys: PasskeySummary[];
}

/* Settings → Passkeys: add one, or remove one (a lost or sold device). Each
   takes effect at once; removing one signs out every other device. */
export function PasskeySettingsPage({ memberId, passkeys }: PasskeySettingsPageProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const supported = useSyncExternalStore(noSubscribe, passkeysSupported, () => false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<PasskeySummary | null>(null);

  async function add() {
    setBusy(true);
    const outcome = await createPasskey(memberId);
    setBusy(false);
    if (outcome.status === "done") router.refresh();
    if (outcome.status === "exists") showToast({ tone: "info", title: "Already set up", message: "This device already has a passkey." });
    if (outcome.status === "cancelled") showToast({ tone: "info", title: "No passkey added", message: PASSKEY_UNUSED });
    if (outcome.status === "failed") showToast({ tone: "error", title: "No passkey added", message: outcome.error });
  }

  async function remove(id: string) {
    setRemoving(null);
    const thisDevice = pushSupported() ? await currentSubscription().then((s) => s?.endpoint ?? null).catch(() => null) : null;
    const result = await removePasskey(id, thisDevice).catch(() => ({ ok: false, error: "Check your connection and try again." }));
    if (result.ok) router.refresh();
    else showToast({ tone: "error", title: "Not removed", message: result.error });
  }

  return (
    <PageContainer size="compact">
      <p className="mb-6 font-serif text-base text-body">Sign in with your face, fingerprint or device PIN.</p>
      {passkeys.length === 0 ? (
        <EmptyState>Your passkeys will appear here.</EmptyState>
      ) : (
        <ul className="border border-ink bg-paper">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center gap-4 border-b border-ink p-4 last:border-b-0">
              <KeyIcon className="size-6 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate font-sans text-base font-bold">{p.name}</div>
                <div className="mt-0.5 font-serif text-sm text-soft">Added {addedOn(p.createdAt)}</div>
              </div>
              <Button size="compact" variant="danger" onClick={() => setRemoving(p)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {supported && (
        <Button disabled={busy} onClick={add} className="mt-6">
          <PlusIcon className="size-4" aria-hidden />
          Add a passkey
        </Button>
      )}
      {removing && (
        <ConfirmModal
          title="Remove this passkey?"
          message={`The one on your ${removing.name} will stop working, and your other devices will be signed out.`}
          confirmLabel="Remove"
          cancelLabel="Keep"
          onConfirm={() => remove(removing.id)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </PageContainer>
  );
}
