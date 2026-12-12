import { useEffect, useState } from 'react';

export interface Loaded<T> {
  data?: T;
  error?: unknown;
  /** The answer shown is not yet for the current key. */
  loading: boolean;
  /** Loads again, keeping what is shown meanwhile. */
  reload: () => void;
}

/**
 * Loads once per key; a newer key wins over a slower older answer. `keep` shows the last answer
 * while the next loads (a cart being re-priced), instead of nothing.
 */
export function useLoad<T>(load: () => Promise<T>, key: string, keep = false): Loaded<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown }>({ key });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ key, data }),
      (error: unknown) => live && setState({ key, error }),
    );
    return () => {
      live = false;
    };
    // Reloads when the key changes; `load` is a fresh closure each render.
  }, [key, round]);
  // An answer for another key is not shown while the new one loads.
  const fresh = state.key === key;
  const current = fresh || keep ? state : { key };
  return {
    data: current.data,
    error: current.error,
    loading: !fresh,
    reload: () => setRound((r) => r + 1),
  };
}

const NAME = 'كشخة';
export const HOME_TITLE = 'كشخة — الثوب العربي الأصيل في سوريا';

/** The tab's title; the server wrote the first one into the page. */
export function useTitle(title: string | null) {
  useEffect(() => {
    if (title !== null) document.title = title ? `${title} | ${NAME}` : HOME_TITLE;
  }, [title]);
}
