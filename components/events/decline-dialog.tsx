"use client";

import { useState, type FormEvent } from "react";
import { Button, Label, Modal, TextArea } from "@/components/shared";
import { DECLINE_MESSAGE_MAX } from "@/lib/events.util";

interface DeclineDialogProps {
  // the note already left, when it's being changed
  initialMessage?: string;
  editing?: boolean;
  // who'll read the note, finishing "Only … will see it."
  readers: string;
  onClose: () => void;
  // saves the answer, returning why not if it couldn't be
  onSave: (message: string) => Promise<string | null>;
}

// saying you can't go, with an optional note for the host
export function DeclineDialog({ initialMessage = "", editing, readers, onClose, onSave }: DeclineDialogProps) {
  const [message, setMessage] = useState(initialMessage);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const problem = await onSave(message);
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  }

  return (
    <Modal onClose={onClose} className="max-w-110" title={editing ? "Edit message" : "Can’t go"}>
      <form onSubmit={handleSubmit} className="px-6 pt-4 pb-6">
        <DeclineMessageField value={message} onChange={setMessage} readers={readers} autoFocus />
        {error && <p className="mt-3 font-sans text-xs font-bold text-danger">{error}</p>}
        <Button type="submit" disabled={busy} className="mt-5 w-full">
          {busy ? "Saving…" : editing ? "Save" : "Can’t go"}
        </Button>
      </form>
    </Modal>
  );
}

export function DeclineMessageField({ value, onChange, readers, autoFocus }: { value: string; onChange: (value: string) => void; readers: string; autoFocus?: boolean }) {
  return (
    <>
      <Label htmlFor="decline-message">Message (optional)</Label>
      <TextArea id="decline-message" value={value} onChange={(e) => onChange(e.target.value)} maxLength={DECLINE_MESSAGE_MAX} rows={3} autoFocus={autoFocus} aria-describedby="decline-readers" />
      <p id="decline-readers" className="mt-2 mb-0 font-serif text-sm text-soft">
        Only {readers} will see it.
      </p>
    </>
  );
}
