import type { ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';

/** Plain words for everything the monitoring records, so nobody has to learn a vocabulary. */
export const SOURCE_LABEL: Record<string, string> = {
  server: 'Server error',
  browser: 'Page problem',
  request: 'Connection problem',
  job: 'Background job',
  assistant: 'Assistant',
  slow: 'Slow response',
  check: 'Self-check',
};
export const SOURCE_HINT: Record<string, string> = {
  server: 'The server hit an error while answering someone.',
  browser: 'A page crashed or raised an error in someone\'s browser.',
  request: 'The browser could not reach the server (it was down, restarting or the connection dropped).',
  job: 'A scheduled background job (timers, reminders, escalations) failed.',
  assistant: 'The assistant could not answer a question.',
  slow: 'The server took too long to answer.',
  check: 'One of the automatic self-checks failed.',
};

export const SEVERITY: Record<string, { label: string; tone: 'coral' | 'amber' | 'blue' | 'green'; hint: string }> = {
  critical: { label: 'Critical', tone: 'coral', hint: 'The app or its data is unusable for many people. Look now.' },
  high: { label: 'High', tone: 'coral', hint: 'A feature is broken for some people.' },
  medium: { label: 'Medium', tone: 'amber', hint: 'Annoying, but people can work around it.' },
  low: { label: 'Low', tone: 'blue', hint: 'Cosmetic, or a one-off that is unlikely to come back.' },
};

export const STATUS: Record<string, { label: string; tone: 'coral' | 'amber' | 'blue' | 'green' }> = {
  new: { label: 'New', tone: 'coral' },
  investigating: { label: 'Looking into it', tone: 'amber' },
  fixed: { label: 'Fixed', tone: 'green' },
  ignored: { label: 'Ignored', tone: 'blue' },
};

export function Pill({ tone, children, title }: { tone: 'coral' | 'amber' | 'blue' | 'green' | 'violet'; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`chip chip-${tone} !px-2.5 !py-0.5 !text-[11px] !font-bold whitespace-nowrap`}>
      {children}
    </span>
  );
}

export const SeverityPill = ({ severity }: { severity: string }) => {
  const s = SEVERITY[severity] ?? SEVERITY.low;
  return <Pill tone={s.tone} title={s.hint}>{s.label}</Pill>;
};
export const StatusPill = ({ status }: { status: string }) => {
  const s = STATUS[status] ?? STATUS.new;
  return <Pill tone={s.tone}>{s.label}</Pill>;
};

export function CheckIcon({ status, className = 'h-5 w-5' }: { status: 'pass' | 'warn' | 'fail'; className?: string }) {
  if (status === 'pass') return <CheckCircle2 className={className} style={{ color: 'var(--green)' }} aria-label="Passing" />;
  if (status === 'warn') return <AlertTriangle className={className} style={{ color: 'var(--amber)' }} aria-label="Warning" />;
  return <XCircle className={className} style={{ color: 'var(--coral)' }} aria-label="Failing" />;
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return 'never';
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
  const d = Math.floor(hr / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function dateTime(iso?: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** "/api/v1/tasks/:id" shown as "/tasks/:id": the prefix is noise. */
export const shortRoute = (r?: string | null) => (r ?? '').replace('/api/v1', '');

/** A card with a title line, an optional one-line explanation and a right-hand slot. */
export function Section({ title, hint, right, children }: { title: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="neu-card !p-0 overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>{title}</h2>
          {hint && <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>{hint}</p>}
        </div>
        {right}
      </header>
      <div className="px-5 pb-5">{children}</div>
    </section>
  );
}

export function Empty({ icon, title, text }: { icon: ReactNode; title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <span className="tile tile-green !w-12 !h-12 !rounded-2xl mb-3">{icon}</span>
      <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>{title}</p>
      {text && <p className="mt-1 max-w-sm text-xs" style={{ color: 'var(--ink-3)' }}>{text}</p>}
    </div>
  );
}

/** A small bar chart (one bar per day or hour) drawn in SVG, so there is nothing to load. */
export function TrendBars({ data, label, color = 'var(--brand)', height = 96 }: { data: { key: string; value: number; caption?: string }[]; label: string; color?: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  const barW = Math.min(w * 0.64, 7); // a single bar must not fill the whole chart
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 100 ${height / 4}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label={label}>
        <line x1="0" x2="100" y1={height / 4 - 0.2} y2={height / 4 - 0.2} stroke="var(--line)" strokeWidth="0.4" />
        {data.map((d, i) => {
          const h = d.value === 0 ? 0.6 : Math.max(1.2, (d.value / max) * (height / 4 - 3));
          return (
            <rect key={d.key} x={i * w + (w - barW) / 2} y={height / 4 - 0.4 - h} width={barW} height={h} rx="0.8" fill={d.value === 0 ? 'var(--line-strong)' : color}>
              <title>{`${d.caption ?? d.key}: ${d.value}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px]" style={{ color: 'var(--ink-3)' }}>
        <span>{data[0]?.caption ?? data[0]?.key}</span>
        <span>{data[data.length - 1]?.caption ?? data[data.length - 1]?.key}</span>
      </div>
    </figure>
  );
}

export const dayCaption = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
