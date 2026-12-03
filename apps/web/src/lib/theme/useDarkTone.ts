import { useCallback, useState } from 'react';

const KEY = 'taskapp.darkTone';
export type DarkTone = 'navy' | 'graphite';

const apply = (tone: DarkTone) => {
  if (tone === 'graphite') document.documentElement.setAttribute('data-tone', 'graphite');
  else document.documentElement.removeAttribute('data-tone');
};

/** Which dark the dark theme uses: deep blue (the default) or neutral near-black. Chosen in Settings, remembered on this device. */
export function useDarkTone() {
  const [tone, setTone] = useState<DarkTone>(() => (localStorage.getItem(KEY) === 'graphite' ? 'graphite' : 'navy'));
  const choose = useCallback((next: DarkTone) => {
    try { localStorage.setItem(KEY, next); } catch { /* storage blocked: the choice lasts until reload */ }
    apply(next);
    setTone(next);
  }, []);
  return { tone, choose };
}
