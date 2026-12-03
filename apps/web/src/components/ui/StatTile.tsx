import { CountUp } from './CountUp';

/** A number on a soft pastel tile: the icon in a white disc, the value large, the label under it. */
const TONE_OF: Record<string, string> = { blue: 'blue', brand: 'blue', emerald: 'green', green: 'green', red: 'coral', rose: 'rose', amber: 'amber', orange: 'amber', purple: 'violet', violet: 'violet', indigo: 'blue', slate: 'sky', sky: 'sky', teal: 'teal', cyan: 'teal' };

export function StatTile({ icon, label, value, sub, color = 'blue' }: { icon: React.ReactNode; label: string; value: string; sub?: string; color?: string }) {
  const tone = TONE_OF[color] ?? 'blue';
  return (
    <div className={`stat-tile tone-${tone} rounded-[18px] p-4 flex items-center gap-3.5 min-w-0`} style={{ background: 'var(--tone-soft)', border: '1px solid color-mix(in srgb, var(--tone) 28%, var(--surface))' }}>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ background: 'var(--surface)', color: 'var(--tone)', border: '1px solid color-mix(in srgb, var(--tone) 30%, var(--surface))' }}>{icon}</span>
      <div className="min-w-0">
        <p className="text-2xl font-extrabold tabular-nums leading-none" style={{ color: 'var(--ink)' }}><CountUp value={value} /></p>
        <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{label}</p>
        {sub && <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{sub}</p>}
      </div>
    </div>
  );
}
