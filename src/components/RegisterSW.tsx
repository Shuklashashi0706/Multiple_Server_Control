'use client';

import { useEffect } from 'react';

/** Registers the shell-only service worker. Never caches API data. */
export function RegisterSW() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline shell is a convenience, not a requirement */
    });
  }, []);
  return null;
}
