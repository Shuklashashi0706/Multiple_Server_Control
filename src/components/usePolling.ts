'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Re-run `fn` every `ms` while `active`, but only when the tab is actually visible — a locked phone
 * generates no traffic. Also fires immediately when the tab becomes visible again, so unlocking the
 * phone shows fresh status rather than whatever was on screen when it locked.
 */
export function usePolling(active: boolean, fn: () => void | Promise<void>, ms = 15_000): void {
  const saved = useRef(fn);
  saved.current = fn;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const tick = () => {
      if (!cancelled && document.visibilityState === 'visible') void saved.current();
    };
    const id = setInterval(tick, ms);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, ms]);
}

/** Re-renders the caller on an interval so "updated 12s ago" labels keep counting up. */
export function useClock(ms = 5_000): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}
