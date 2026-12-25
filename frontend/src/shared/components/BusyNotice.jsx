import { useSyncExternalStore } from 'react';
import { busyStore } from '../api/busyRetry';

// "Busy, trying again": shown while a sign-up, sign-in or password reset waits to be sent again. The person does not press anything.
export function BusyNotice() {
  const busy = useSyncExternalStore(busyStore.subscribe, busyStore.get);
  if (!busy) return null;
  return (
    <p role="status" className="text-sm text-slate-600">
      Busy, trying again…
    </p>
  );
}
