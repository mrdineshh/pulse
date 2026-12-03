import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

const PREFIX = 'pulse.filters.';

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(PREFIX + key);
  } catch {
    return null; // storage blocked: filters just are not remembered
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null || value === '') sessionStorage.removeItem(PREFIX + key);
    else sessionStorage.setItem(PREFIX + key, value);
  } catch {
    /* ignore */
  }
}

/**
 * useState that remembers its value while the person moves around the app (and if they reload), so a filter is still there when they come
 * back from opening a task. It is kept for this browser tab only. Use a different `key` for each filter on each page.
 */
export function usePersistedState<T>(key: string, initial: T): [T, (next: T | ((cur: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    const saved = read(key);
    if (saved === null) return initial;
    try {
      return JSON.parse(saved) as T;
    } catch {
      return initial;
    }
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    write(key, JSON.stringify(value));
  }, [key, value]);
  const set = useCallback((next: T | ((cur: T) => T)) => setValue(next), []);
  return [value, set];
}

/**
 * For pages whose filters live in the address (?priority_id=...): remember them, and when the person comes back to the page with a bare
 * address (from the menu, or "Back"), put them back. "Clear all" empties the address and so empties the memory too.
 */
export function usePersistedParams(key: string, exclude: string[] = []) {
  const [params, setParams] = useSearchParams();
  // things that describe what is open right now (not a filter) are never remembered
  const remembered = new URLSearchParams(params);
  for (const k of exclude) remembered.delete(k);
  const text = remembered.toString();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      const saved = text === '' ? read(key) : null;
      if (saved) {
        setParams(new URLSearchParams(saved), { replace: true }); // put the remembered filters back (the memory stays as it is)
        return;
      }
    }
    write(key, text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, text]);
}
