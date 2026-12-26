import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { calm } from '../../lib/motion/pulse';
import { useStage } from './PageStage';

/**
 * A number that turns like an odometer: each digit is a wheel that rolls to its value when the number is first seen and when it changes,
 * then plain text takes its place. Text without a digit from 1 to 9 ("—", "0", "Done") is shown as it is.
 */
export function CountUp({ value, className = '' }: { value: string | number; duration?: number; delay?: number; className?: string }) {
  const text = String(value);
  const stage = useStage();
  const ready = !stage || stage.ready;
  const turns = text.length <= 24 && /[1-9]/.test(text) && !calm();
  const [rolled, setRolled] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const rolling = turns && ready && rolled !== text;

  // before the first paint of a finished page the wheels stand at 0, so the number is never seen full and then empty again
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !rolling) return;
    let runs: Animation[] = [];
    const roll = () => {
      runs = [...el.querySelectorAll<HTMLElement>('o-w')].map((w, i) => w.animate(
        [{ transform: 'translateY(0)' }, { transform: `translateY(-${w.dataset.d}lh)` }],
        { duration: 600 + i * 70, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' },
      ));
      Promise.all(runs.map((a) => a.finished)).then(() => setRolled(text)).catch(() => {});
    };
    // a number below the fold turns when it is first scrolled to
    const seen = new IntersectionObserver(([x]) => { if (x.isIntersecting) { seen.disconnect(); roll(); } });
    seen.observe(el);
    return () => { seen.disconnect(); runs.forEach((a) => a.cancel()); };
  }, [text, rolling]);
  useEffect(() => { if (!turns) setRolled(text); }, [turns, text]);

  return (
    <span ref={box} className={`num ${className}`} aria-label={rolling ? text : undefined}>
      {rolling ? [...text].map((ch, i) => (/\d/.test(ch)
        ? <o-d key={`${text}${i}`} aria-hidden="true"><o-w data-d={ch}>{'0\n1\n2\n3\n4\n5\n6\n7\n8\n9'}</o-w></o-d>
        : <span key={`${text}${i}`} aria-hidden="true">{ch}</span>)) : text}
    </span>
  );
}
