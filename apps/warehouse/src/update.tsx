import { Button } from '@althobe/ui/components';
import { useEffect, useSyncExternalStore } from 'react';

// «في تحديث جديد»: a page left open all day keeps running the release it was opened with. This asks
// the server now and then which release it serves, and says so in a corner when it is a newer one.
// It never reloads by itself, and stays away while a sale or an exchange is on the screen.

const CHECK_EVERY_MS = 5 * 60_000;
/** «بعدين» is respected for this long. */
const LATER_MS = 30 * 60_000;

let ready = false;
let laterUntil = 0;
let working = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const visible = () => ready && working === 0 && Date.now() >= laterUntil;

/** `running`: the built script this page started from, e.g. /assets/index-4f2a.js. */
export function watchForUpdates(running: string) {
  const check = async () => {
    if (ready || document.visibilityState === 'hidden') return;
    try {
      const response = await fetch('/api/v1/mode', { cache: 'no-store' });
      const { data } = (await response.json()) as { data?: { release?: string | null } };
      if (data?.release && data.release !== running) {
        ready = true;
        changed();
      }
    } catch {
      // No internet: the next check asks again.
    }
  };
  setInterval(() => {
    void check();
    // «بعدين» may be over.
    changed();
  }, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => void check());
  window.addEventListener('online', () => void check());
}

/** While `active`, something would be lost by a reload: the notice waits. */
export function useWorking(active: boolean) {
  useEffect(() => {
    if (!active) return;
    working++;
    changed();
    return () => {
      working--;
      changed();
    };
  }, [active]);
}

export function UpdateNotice() {
  const show = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, visible);
  if (!show) return null;
  return (
    <div
      role="status"
      className="fixed start-4 bottom-4 z-30 max-w-xs rounded-xl border-2 border-brand bg-white p-4 shadow-lg print:hidden"
    >
      <div className="font-bold">✨ في تحديث جديد للسيستم</div>
      <p className="mb-3 text-sm text-ink-muted">خلّص يلي بإيدك، وبعدين حدّث. بياخد ثواني.</p>
      <div className="flex gap-2">
        <Button onClick={() => window.location.reload()}>حدّث هلأ</Button>
        <Button
          variant="ghost"
          onClick={() => {
            laterUntil = Date.now() + LATER_MS;
            changed();
          }}
        >
          بعدين
        </Button>
      </div>
    </div>
  );
}
