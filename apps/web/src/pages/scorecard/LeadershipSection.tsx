import { useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import type { LeadershipPart, LeadershipRow } from '@taskapp/shared-types';
import { useLeadership } from '../../features/tasks/hooks';
import { DateRangePicker, resolvePreset, type DateRangeResult } from '../../components/DateRangePicker';
import { Avatar } from '../../components/ui/Avatar';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { istRangeIso, localYmd } from '../../lib/utils/dates';
import { useSessionStore } from '../../lib/auth/session-store';
import { actingRoleNames } from '../../lib/auth/roles';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { MonthStepper } from './MonthStepper';
import { FirstName } from '../../components/ui/FirstName';

const fmt = (n: number | null | undefined) => (typeof n !== 'number' || !Number.isFinite(n) ? '0' : Number.isInteger(n) ? String(n) : n.toFixed(1));

const PART_TONES = ['blue', 'violet', 'teal', 'amber', 'rose', 'green'];

/** One leader: a single row with a coloured mini bar per measure and the score; click to see what each measure is based on. */
function Row({ r }: { r: LeadershipRow }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-2xl" style={open ? { background: 'var(--surface-2)' } : undefined}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="list-row w-full text-left !py-2.5" aria-expanded={open}>
        <Avatar name={r.full_name} size={34} />
        <span className="min-w-0 w-44 shrink-0">
          <span className="block break-words text-sm font-bold" style={{ color: 'var(--ink)' }}><FirstName name={r.full_name} /></span>
          <span className="block break-words text-[11px]" style={{ color: 'var(--ink-3)' }}>{r.role === 'Head' ? 'Head' : 'Manager'}{r.departments.length ? ` · ${r.departments.map((d) => d.name).join(', ')}` : ''}</span>
        </span>
        <span className="hidden md:flex flex-1 items-center gap-1.5 min-w-0">
          {r.parts.map((p: LeadershipPart, i) => {
            const judged = p.ratio != null;
            const tone = PART_TONES[i % PART_TONES.length];
            return (
              <span key={p.key} className="flex-1 min-w-0" title={`${p.label}: ${judged ? `${fmt(p.points ?? 0)} of ${p.weight}` : 'not judged'}`}>
                <span className="block h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-3)' }}>
                  <span className="block h-full rounded-full" style={{ width: `${judged ? Math.max(4, Math.round((p.ratio as number) * 100)) : 0}%`, background: `var(--${tone === 'blue' ? 'brand' : tone})` }} />
                </span>
                <span className="block break-words text-[10px] mt-1 font-semibold" style={{ color: judged ? 'var(--ink-2)' : 'var(--ink-3)' }}>{p.label}</span>
              </span>
            );
          })}
        </span>
        <span className="ml-auto text-right shrink-0">
          <span className="text-xl font-extrabold tabular-nums" style={{ color: r.score == null ? 'var(--ink-3)' : 'var(--ink)' }}>{r.score == null ? '—' : fmt(r.score)}</span>
          <span className="text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>{r.score == null ? '' : ' /100'}</span>
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: 'var(--ink-3)' }} />
      </button>
      {open && (
        <div className="px-3 pb-3 grid gap-2 sm:grid-cols-2">
          {r.parts.map((p: LeadershipPart, i) => {
            const judged = p.ratio != null;
            return (
              <div key={p.key} className={`rounded-xl px-3 py-2 tone-${PART_TONES[i % PART_TONES.length] === 'blue' ? 'blue' : PART_TONES[i % PART_TONES.length]}`} style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-bold" style={{ color: 'var(--ink)' }}>{p.label}</span>
                  <span className="tabular-nums font-bold" style={{ color: judged ? 'var(--tone)' : 'var(--ink-3)' }}>{judged ? `${fmt(p.points ?? 0)} / ${p.weight}` : 'not judged'}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--ink-2)' }}>{p.detail}</p>
              </div>
            );
          })}
          <p className="sm:col-span-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>Own tasks (not part of the score): {r.facts.own_tasks_done} finished, {r.facts.own_tasks_open} open.</p>
        </div>
      )}
    </li>
  );
}

/** Managers, heads of department and Management: how the leaders are doing, month by month. Employees never see this (and are never listed in it). */
export function LeadershipSection() {
  const [range, setRange] = usePersistedState<DateRangeResult>('scorecard.leadership.range', (() => {
    const { start, end } = resolvePreset('this_month');
    return { preset: 'this_month', start: localYmd(start), end: localYmd(end) };
  })());
  const { start, end } = istRangeIso(range.start, range.end);
  const names = actingRoleNames(useSessionStore((st) => st.currentUser));
  const allowed = names.has('Manager') || names.has('Head') || names.has('Management') || names.has('Viewer') || names.has('Admin');
  const { data, isLoading, isError } = useLeadership(start, end, allowed);
  if (!allowed || isError) return null; // employees never see it
  return (
    <section className="neu-card">
      <div className="card-head flex-wrap">
        <h2 className="flex items-center gap-2"><ShieldCheck className="w-4 h-4" style={{ color: 'var(--brand)' }} /> Leadership scorecard</h2>
        <div className="flex flex-wrap items-center gap-2">
          <MonthStepper value={range} onChange={setRange} />
          <div className="w-52"><DateRangePicker value={range} onChange={setRange} /></div>
        </div>
      </div>
      <p className="-mt-1 mb-2 text-xs" style={{ color: 'var(--ink-3)' }}>Click a name for the details.</p>
      {isLoading && <ContentLoader compact />}
      <ul className="space-y-1">
        {data?.map((r) => <Row key={r.user_id} r={r} />)}
        {data?.length === 0 && <li className="text-center text-sm py-4" style={{ color: 'var(--ink-3)' }}>No managers or heads to show.</li>}
      </ul>
    </section>
  );
}
