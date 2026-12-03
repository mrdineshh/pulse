import { useEffect, useRef, useState } from 'react';

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

/** Splits "12", "90%", "1,234", "96.7 marks", "8 h" into what comes before, the number, and what follows. */
function parts(v: string | number): { pre: string; num: number; decimals: number; comma: boolean; post: string } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { pre: '', num: v, decimals: Number.isInteger(v) ? 0 : (String(v).split('.')[1] ?? '').length, comma: false, post: '' } : null;
  const m = /^(\D*?)(-?\d[\d,]*(?:\.\d+)?)(.*)$/s.exec(v.trim());
  if (!m) return null;
  const raw = m[2];
  const num = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  return { pre: m[1], num, decimals: (raw.split('.')[1] ?? '').length, comma: raw.includes(','), post: m[3] };
}

const fmt = (n: number, decimals: number, comma: boolean) => {
  const s = n.toFixed(decimals);
  return comma ? Number(s).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : s;
};

/**
 * A number that counts up from 0 to its value when it first appears, and glides from the old value to the new one when it changes.
 * Text that is not a number ("—", "…", "Done") is shown as it is. Respects "reduce motion".
 */
export function CountUp({ value, duration = 1000, delay = 120, className = '' }: { value: string | number; duration?: number; delay?: number; className?: string }) {
  const target = parts(value);
  const shown = useRef(0);
  const [text, setText] = useState<string>(() => (target && !reduced() ? `${target.pre}${fmt(0, target.decimals, target.comma)}${target.post}` : String(value)));
  const first = useRef(true);

  useEffect(() => {
    const t = parts(value);
    if (!t) { setText(String(value)); return; }
    if (reduced()) { shown.current = t.num; setText(`${t.pre}${fmt(t.num, t.decimals, t.comma)}${t.post}`); return; }
    const from = shown.current;
    const to = t.num;
    const wait = first.current ? delay : 0;
    first.current = false;
    let raf = 0;
    let start = 0;
    const timer = window.setTimeout(() => {
      const tick = (now: number) => {
        if (!start) start = now;
        const k = easeOutExpo(Math.min(1, (now - start) / duration));
        const cur = from + (to - from) * k;
        shown.current = cur;
        setText(`${t.pre}${fmt(k >= 1 ? to : cur, t.decimals, t.comma)}${t.post}`);
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, wait);
    return () => { window.clearTimeout(timer); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [String(value)]);

  return <span className={`count-up ${className}`}>{text}</span>;
}
