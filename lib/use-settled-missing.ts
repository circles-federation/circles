"use client";

import { useEffect, useRef, useState } from "react";
import { useAppState } from "@/components/providers/app-state-provider";

// a reload that couldn't be taken in (offline, a change of ours it might
// predate) is tried again this many times, this far apart, before the thing
// is called missing
const RELOAD_TRIES = 4;
const RELOAD_GAP_MS = 3000;

/* Whether to treat something a page was opened on as missing. The app's data
   is loaded once and refreshed about a minute apart, so a page opened by a
   tapped notification can be for something this copy doesn't hold yet: it
   asks the server again first, and only once that has answered (or can't be
   reached after a few tries) is the thing really missing. */
export function useSettledMissing(found: boolean, key: string): boolean {
  const { reload } = useAppState();
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  const [settled, setSettled] = useState<string | null>(null);
  // found again, so if it goes later it's asked about afresh
  if (found && settled !== null) setSettled(null);

  useEffect(() => {
    if (found || settled === key) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function attempt(n: number) {
      const ok = await latest.current().catch(() => false);
      if (!current) return;
      if (ok || n >= RELOAD_TRIES) setSettled(key);
      else timer = setTimeout(() => attempt(n + 1), RELOAD_GAP_MS);
    }
    attempt(1);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [found, key, settled]);

  return !found && settled === key;
}
