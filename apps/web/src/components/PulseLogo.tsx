import { useId, useRef, useState } from 'react';

/** The heartbeat line: flat, a small bump, a tall spike, a deep dip, a small bump, flat. One drawing for the logo, the loader and the tab icon. */
const PULSE_LINE = 'M5 16h5l3-7 6 14 3-7h6';

/**
 * The Pulse logo: the blue rounded square with the heartbeat line (the same symbol as the browser tab icon). It is the logo everywhere:
 * the menu, the sign-in page, loading screens and emails. Never a plain letter "P".
 */
export function PulseLogo({ size = 36, className = '', tilt = false }: { size?: number; className?: string; /** Tilts toward the pointer and draws its line on hover (the menu and the sign-in page). */ tilt?: boolean }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<HTMLSpanElement>(null);
  const move = (e: React.MouseEvent) => {
    const el = ref.current;
    if (!el || !tilt) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--ry', `${(x * 26).toFixed(1)}deg`);
    el.style.setProperty('--rx', `${(-y * 26).toFixed(1)}deg`);
  };
  const leave = () => { ref.current?.style.setProperty('--ry', '0deg'); ref.current?.style.setProperty('--rx', '0deg'); };
  const svg = (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Pulse" className={`shrink-0 ${className}`}>
      <defs>
        <linearGradient id={`pg-${id}`} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" style={{ stopColor: "var(--trace-a, #3366ff)" }} />
          <stop offset="100%" stopColor="#3b82f6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#pg-${id})`} />
      <path d={PULSE_LINE} fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" pathLength={100} className={tilt ? 'logo-line' : undefined} />
    </svg>
  );
  if (!tilt) return svg;
  return <span ref={ref} className="logo-tilt" onMouseMove={move} onMouseLeave={leave} style={{ width: size, height: size }}>{svg}</span>;
}

/** One turn of the loading ring, in milliseconds. The page shown before the app starts (index.html) turns at the same pace. */
export const PULSE_TURN_MS = 1600;
/** The loader's heartbeat line: the logo's own shape, drawn a little wider because it stands alone. */
const LOADER_LINE = 'M3 16h6.5l3.2-8 6.4 16 3.2-8H29';

/**
 * The one loading mark: a soft-tailed arc going round the heartbeat line, which is drawn from left to right once with each turn. No tile and
 * no background. Everything that moves is moved with transforms only, which the browser keeps smooth even while the page behind is busy
 * being built (that is what made the earlier version stutter). The page shown before the app starts (index.html) draws the same thing.
 */
export function PulseMark({ size = 104 }: { size?: number }) {
  // every mark keeps time by the same clock, so one taking over from another carries on without a jump
  const [delay] = useState(() => `-${Math.round(performance.now() % PULSE_TURN_MS)}ms`);
  const line = Math.round(size * 0.62);
  const height = Math.round(line * 0.72);
  const beat = (className: string) => (
    <svg className={className} width={line} height={height} viewBox="1 5 30 22">
      <path d={LOADER_LINE} />
    </svg>
  );
  return (
    <span className="pm" style={{ width: size, height: size, ['--pm-delay' as string]: delay, ['--pm-edge' as string]: `${Math.max(2.5, size * 0.032)}px` }} aria-hidden="true">
      <span className="pm-track" />
      <span className="pm-arc" />
      <span className="pm-beat" style={{ width: line, height }}>
        {beat('pm-rest')}
        <span className="pm-window-on">
          <span className="pm-still">{beat('pm-line')}</span>
        </span>
      </span>
    </span>
  );
}
