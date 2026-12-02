"use client";

import { useEffect, useRef, useState } from "react";
import { useAppState } from "@/components/providers/app-state-provider";

/* Whether to treat something a page was opened on as missing. The app's data
   is loaded once and refreshed about a minute apart, so a page opened by a
   tapped notification can be for something this copy doesn't hold yet: it
   asks the server again first, and only once that has answered (or can't be
   reached) is the thing really missing. */
export function useSettledMissing(found: boolean, key: string): boolean {
  const { reload } = useAppState();
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (found || settled === key) return;
    let current = true;
    latest.current().finally(() => {
      if (current) setSettled(key);
    });
    return () => {
      current = false;
    };
  }, [found, key, settled]);
  return !found && settled === key;
}
