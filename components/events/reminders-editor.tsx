"use client";

import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { Button, Input, Select } from "@/components/shared";
import { MAX_REMINDERS, MAX_REMINDER_DAYS, MAX_REMINDER_HOURS, reminderHours, reminderStillToCome, type ReminderDraft, type ReminderUnit } from "@/lib/events.util";
import type { ReminderHours } from "@/lib/types";

/* The event form's reminders, on a view of their own: up to MAX_REMINDERS
   rows of a number and hours or days before. A row says so when its number
   is out of range, repeats an earlier one, or its time has already passed
   (except for one `saved` on the event, which may well have been sent). */
export function RemindersEditor({
  reminders,
  onChange,
  date,
  start,
  now,
  repeats,
  saved,
}: {
  reminders: ReminderDraft[];
  onChange: (reminders: ReminderDraft[]) => void;
  date: string;
  start: string;
  now: number | null;
  repeats: boolean;
  saved: ReminderHours[];
}) {
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const set = (i: number, patch: Partial<ReminderDraft>) => onChange(reminders.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div>
      <ul className="border-t border-ink">
        {reminders.map((r, i) => {
          const hours = reminderHours(r);
          const problem =
            hours === null
              ? r.amount && `Enter 1 to ${r.unit === "days" ? MAX_REMINDER_DAYS : MAX_REMINDER_HOURS}.`
              : reminders.findIndex((x) => reminderHours(x) === hours) < i
                ? "Already added."
                : now !== null && !saved.includes(hours) && !reminderStillToCome({ date, start }, hours, new Date(now))
                  ? repeats
                    ? "Too late for the first date."
                    : "Too late for this one to be sent."
                  : "";
          return (
            <li key={i} className="border-b border-faint py-4">
              <div className="flex items-center gap-2">
                {/* Input is w-full, so its width is set from outside */}
                <div className="w-20 shrink-0">
                  <Input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={r.unit === "days" ? MAX_REMINDER_DAYS : MAX_REMINDER_HOURS}
                    value={r.amount}
                    onChange={(e) => set(i, { amount: e.target.value })}
                    aria-label={`Reminder ${i + 1} number`}
                    autoFocus={focusIndex === i}
                  />
                </div>
                <Select value={r.unit} onChange={(e) => set(i, { unit: e.target.value as ReminderUnit })} aria-label={`Reminder ${i + 1} unit`} className="min-w-0 flex-1">
                  <option value="hours">{r.amount === "1" ? "hour" : "hours"} before</option>
                  <option value="days">{r.amount === "1" ? "day" : "days"} before</option>
                </Select>
                <button
                  type="button"
                  onClick={() => onChange(reminders.filter((_, j) => j !== i))}
                  aria-label={`Remove reminder ${i + 1}`}
                  className="hit relative flex size-9 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-soft hover:text-ink"
                >
                  <XMarkIcon className="size-4" strokeWidth={2.5} />
                </button>
              </div>
              {problem && <p className="mt-1.5 font-serif text-sm leading-snug text-soft">{problem}</p>}
            </li>
          );
        })}
      </ul>
      {reminders.length < MAX_REMINDERS && (
        <Button
          variant="secondary"
          size="compact"
          onClick={() => {
            setFocusIndex(reminders.length);
            onChange([...reminders, { amount: "", unit: "hours" }]);
          }}
          className="mt-4"
        >
          <PlusIcon className="size-4" strokeWidth={2.5} />
          Add reminder
        </Button>
      )}
    </div>
  );
}
