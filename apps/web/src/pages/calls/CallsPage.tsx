import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { FilterBar, SearchBox, FilterSeparator } from '../../components/ui/FilterBar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, ChevronRight, Clock, Hourglass, ListTodo, Pencil, PhoneCall, Search, Send, X, Zap } from 'lucide-react';
import type { CustomerCall } from '@taskapp/shared-types';
import { apiClient } from '../../lib/api-client/client';
import { useRoleScope } from '../../lib/permissions/useRoleScope';
import { usePermission } from '../../lib/permissions/usePermission';
import { Avatar } from '../../components/ui/Avatar';
import { FilterField, FilterMenu } from '../../components/ui/FilterMenu';
import { NeuSelect } from '../../components/NeuSelect';
import { EmptyState } from '../../components/EmptyState';
import { useDepartments, useUsers } from '../../features/tasks/hooks';
import { CallFormModal, type CallFormMode } from '../../features/calls/CallFormModal';
import { CallDrawer, formatCallDate, formatDuration } from '../../features/calls/CallDrawer';
import { useCalls, useDeleteCall } from '../../features/calls/hooks';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { CountUp } from '../../components/ui/CountUp';
import { Flow, useFlow } from '../../components/ui/useFlow';
import { appConfirm } from '../../components/ConfirmHost';
import { toast } from '../../lib/toast/toast-store';
import { shortDay } from '../../lib/utils/stage';
import { FirstName } from '../../components/ui/FirstName';

type Period = 'week' | 'month' | 'last30' | 'all';
const PERIOD_LABEL: Record<Exclude<Period, 'month'>, string> = { week: 'This week', last30: 'Last 30 days', all: 'All time' };
const firstOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const shiftMonth = (d: Date, by: number) => new Date(d.getFullYear(), d.getMonth() + by, 1);
const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function periodRange(p: Period, month: Date): { from?: string; to?: string } {
  const now = new Date();
  if (p === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return { from: ymd(start) };
  }
  if (p === 'month') return { from: ymd(month), to: ymd(new Date(month.getFullYear(), month.getMonth() + 1, 0)) };
  if (p === 'last30') return { from: ymd(new Date(now.getTime() - 29 * 86_400_000)) };
  return {};
}

/** One call: a row with its length on a coloured tile, the customer, what happened and who made it. */
function CallCard({ call, onOpen }: { call: CustomerCall; onOpen: () => void }) {
  const len = call.duration_minutes > 0 ? formatDuration(call.duration_minutes).replace(' min', 'm').replace(' h ', 'h ').replace(' h', 'h') : '—';
  const tone = call.details_pending ? 'amber' : call.pending_change ? 'violet' : call.duration_minutes > 60 ? 'rose' : call.duration_minutes >= 30 ? 'teal' : 'blue';
  return (
    <button type="button" onClick={onOpen} className="call-row group">
      <span className={`call-len tone-${tone}`}><Clock className="w-3.5 h-3.5" /><b>{len}</b></span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.95rem] font-bold leading-snug break-words group-hover:underline" style={{ color: 'var(--ink)' }}>{call.customer_name}</span>
          {call.details_pending && <span className="chip chip-amber !text-[10px] !py-0"><Hourglass className="w-3 h-3" /> Details needed</span>}
          {call.pending_change && <span className="chip chip-violet !text-[10px] !py-0">Change pending</span>}
          {call.converted_from_task_title && !call.details_pending && <span className="chip !text-[10px] !py-0">From a task</span>}
        </span>
        <span className="mt-0.5 block text-[13px] line-clamp-2 break-words max-md:![display:-webkit-box]" style={{ color: call.description ? 'var(--ink-2)' : 'var(--ink-3)' }}>
          {call.description || 'No details written yet.'}
        </span>
        <span className="mt-1.5 flex items-center gap-2 text-xs" style={{ color: 'var(--ink-3)' }}>
          <Avatar name={call.owner.full_name} size={20} />
          <span className="font-semibold" style={{ color: 'var(--ink-2)' }}><FirstName name={call.owner.full_name} /></span>
          <span>· {call.department.name}</span>
        </span>
      </span>
      <ChevronRight className="w-4 h-4 shrink-0 self-center opacity-40 group-hover:opacity-100" style={{ color: 'var(--brand)' }} />
    </button>
  );
}

/** The Calls sub-page of All Tasks. The Add call button and the form live in the All Tasks header. */
export function CallsPanel({ monthSlot, filterSlot }: { filterSlot?: HTMLElement | null; /** on a computer the month arrows sit in the page banner */ monthSlot?: HTMLElement | null }) {
  const [params, setParams] = useSearchParams();
  const isManager = usePermission('task.delete');
  const isAdmin = usePermission('role.manage');
  const { hasOrgWideAccess, canSwitchDepartment } = useRoleScope();
  const canSeeOthers = isManager || isAdmin || hasOrgWideAccess;

  const [period, setPeriod] = usePersistedState<Period>('calls.period', 'month');
  const [month, setMonth] = useState(() => firstOfMonth(new Date()));
  const thisMonth = firstOfMonth(new Date());
  const isCurrentMonth = sameMonth(month, thisMonth);
  const [search, setSearch] = usePersistedState('calls.search', '');
  const [departmentId, setDepartmentId] = usePersistedState('calls.departmentId', '');
  const [ownerId, setOwnerId] = usePersistedState('calls.ownerId', '');
  const [onlyPending, setOnlyPending] = usePersistedState('calls.onlyPending', false);
  const [onlyChangePending, setOnlyChangePending] = usePersistedState('calls.onlyChangePending', false);
  const [length, setLength] = usePersistedState<'any' | 'short' | 'medium' | 'long'>('calls.length', 'any');
  const [sort, setSort] = usePersistedState<'newest' | 'oldest' | 'longest' | 'shortest'>('calls.sort', 'newest');

  // The open call is kept in the page, not in the address: a link that still carries ?call=<id> is taken in and the address is cleaned.
  const [openId, setOpenId] = useState<string | null>(() => params.get('call'));
  useEffect(() => {
    const linked = params.get('call');
    if (!linked) return;
    setOpenId(linked);
    setParams((p) => { const n = new URLSearchParams(p); n.delete('call'); return n; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const { data: departments } = useDepartments();
  const { data: members } = useUsers(departmentId || undefined, true);
  const filters = useMemo(
    () => ({ ...periodRange(period, month), department_id: departmentId || undefined, owner_id: ownerId || undefined, pending_details: onlyPending || undefined, q: search.trim() || undefined }),
    [period, month, departmentId, ownerId, onlyPending, search],
  );
  const { data: rawCalls = [], isLoading } = useCalls(filters);
  const calls = useMemo(() => {
    let list = rawCalls;
    if (onlyChangePending) list = list.filter((c) => c.pending_change);
    if (length === 'short') list = list.filter((c) => c.duration_minutes > 0 && c.duration_minutes < 30);
    if (length === 'medium') list = list.filter((c) => c.duration_minutes >= 30 && c.duration_minutes <= 60);
    if (length === 'long') list = list.filter((c) => c.duration_minutes > 60);
    const by = { newest: (a: CustomerCall, b: CustomerCall) => b.call_date.localeCompare(a.call_date), oldest: (a: CustomerCall, b: CustomerCall) => a.call_date.localeCompare(b.call_date), longest: (a: CustomerCall, b: CustomerCall) => b.duration_minutes - a.duration_minutes, shortest: (a: CustomerCall, b: CustomerCall) => a.duration_minutes - b.duration_minutes }[sort];
    return [...list].sort(by);
  }, [rawCalls, onlyChangePending, length, sort]);
  const { data: openedFromLink } = useQuery({ queryKey: ['calls', 'one', openId], queryFn: () => apiClient.calls.get(openId!), enabled: !!openId && !calls.some((c) => c.id === openId) });
  const openCall = calls.find((c) => c.id === openId) ?? openedFromLink ?? null;

  const needMyDetails = calls.filter((c) => c.can_fill_details);
  const [fillCall, setFillCall] = useState<CustomerCall | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, CustomerCall[]>();
    for (const c of calls) map.set(c.call_date, [...(map.get(c.call_date) ?? []), c]);
    const days = [...map.entries()];
    // Newest / oldest sort by day; longest / shortest keep one list in that order.
    return sort === 'oldest' ? days.sort((a, b) => a[0].localeCompare(b[0])) : sort === 'newest' ? days.sort((a, b) => b[0].localeCompare(a[0])) : days;
  }, [calls, sort]);

  const days = useFlow(groups, 2, [period, month.getTime(), search, departmentId, ownerId, onlyPending, onlyChangePending, length, sort].join());
  const setOpenDay = (day: string) => {
    const at = groups.findIndex(([d]) => d === day);
    if (filterSlot) days.go(Math.floor(at / 2));
    else document.getElementById(`calls-${day}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const remove = useDeleteCall();
  const [form, setForm] = useState<{ mode: CallFormMode; call: CustomerCall } | null>(null);
  const askDelete = async (id: string) => {
    if (!(await appConfirm({ title: 'Delete this call?', message: 'It disappears from the call log. This cannot be undone.', confirmLabel: 'Delete', variant: 'danger' }))) return;
    try { await remove.mutateAsync(id); toast.success('Call deleted'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not delete the call'); }
  };
  const totalMinutes = calls.reduce((s, c) => s + c.duration_minutes, 0);
  const pendingCount = calls.filter((c) => c.details_pending).length;
  const activeCount = (departmentId ? 1 : 0) + (ownerId ? 1 : 0) + (onlyPending ? 1 : 0) + (onlyChangePending ? 1 : 0) + (length !== 'any' ? 1 : 0) + (sort !== 'newest' ? 1 : 0) + (period !== 'month' || !isCurrentMonth ? 1 : 0) + (search ? 1 : 0);
  const showDepartments = canSwitchDepartment && (departments?.length ?? 0) > 1;

  const monthBar = (
    <div className={monthSlot ? 'flex items-center gap-2' : 'neu-card !py-2.5 flex items-center justify-between gap-3'}>
        <button type="button" onClick={() => { setPeriod('month'); setMonth((m) => shiftMonth(m, -1)); }} className="wk-arrow" aria-label="Previous month" title="Previous month"><ChevronLeft className="w-4 h-4" /></button>
        <div className="min-w-[9rem] text-center">
          <p className="text-base font-extrabold" style={{ color: monthSlot ? '#fff' : 'var(--ink)' }}>
            {period === 'month' ? month.toLocaleString(undefined, { month: 'long', year: 'numeric' }) : PERIOD_LABEL[period as Exclude<Period, 'month'>]}
          </p>
          {(period !== 'month' || !isCurrentMonth) && (
            <button type="button" onClick={() => { setPeriod('month'); setMonth(thisMonth); }} className="text-[11px] font-semibold hover:underline" style={{ color: monthSlot ? '#cfe0ff' : 'var(--brand)' }}>Back to this month</button>
          )}
        </div>
        <button type="button" disabled={period === 'month' && isCurrentMonth} onClick={() => { setPeriod('month'); setMonth((m) => (sameMonth(m, thisMonth) || m > thisMonth ? thisMonth : shiftMonth(m, 1))); }} className="wk-arrow disabled:opacity-40" aria-label="Next month" title="Next month"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );
  const periodName = period === 'month' ? month.toLocaleString(undefined, { month: 'long', year: 'numeric' }) : PERIOD_LABEL[period as Exclude<Period, 'month'>];
  const stepMonth = (by: number) => { setPeriod('month'); setMonth((m) => (by > 0 && (sameMonth(m, thisMonth) || m > thisMonth) ? thisMonth : shiftMonth(m, by))); };
  const deskMonth = (
    <div className="row monthnav">
      <button type="button" className="icon-btn" onClick={() => stepMonth(-1)} aria-label="Previous month"><ChevronLeft className="i" /></button>
      <b>{periodName}</b>
      <button type="button" className="icon-btn" disabled={period === 'month' && isCurrentMonth} onClick={() => stepMonth(1)} aria-label="Next month"><ChevronRight className="i" /></button>
    </div>
  );
  // how many calls each day of the shown month had
  const rhythm = period === 'month' ? Array.from({ length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() }, (_, i) => {
    const key = ymd(new Date(month.getFullYear(), month.getMonth(), i + 1));
    return { key, day: i + 1, n: calls.filter((c) => c.call_date === key).length };
  }) : [];
  const busiest = Math.max(1, ...rhythm.map((r) => r.n));

  const filterMenu = (
    <FilterMenu activeCount={activeCount} onReset={() => { setSearch(''); setPeriod('month'); setMonth(firstOfMonth(new Date())); setDepartmentId(''); setOwnerId(''); setOnlyPending(false); setOnlyChangePending(false); setLength('any'); setSort('newest'); }} align="right">
          <FilterField label="Period">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => { setPeriod('month'); setMonth(thisMonth); }} className={`pill !py-1 !px-3 !text-xs ${period === 'month' && isCurrentMonth ? 'active' : ''}`}>This month</button>
              <button type="button" onClick={() => { setPeriod('month'); setMonth(shiftMonth(thisMonth, -1)); }} className={`pill !py-1 !px-3 !text-xs ${period === 'month' && sameMonth(month, shiftMonth(thisMonth, -1)) ? 'active' : ''}`}>Last month</button>
              {(Object.keys(PERIOD_LABEL) as (keyof typeof PERIOD_LABEL)[]).map((p) => (
                <button key={p} type="button" onClick={() => setPeriod(p)} className={`pill !py-1 !px-3 !text-xs ${period === p ? 'active' : ''}`}>{PERIOD_LABEL[p]}</button>
              ))}
              {period === 'month' && !isCurrentMonth && !sameMonth(month, shiftMonth(thisMonth, -1)) && <span className="pill !py-1 !px-3 !text-xs active">{month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</span>}
            </div>
          </FilterField>
          {showDepartments && (
            <FilterField label="Department">
              <NeuSelect value={departmentId} onChange={(v) => { setDepartmentId(v); setOwnerId(''); }} options={[{ value: '', label: 'All departments' }, ...(departments ?? []).map((d: any) => ({ value: d.id, label: d.name }))]} style={{ width: '100%' }} />
            </FilterField>
          )}
          {canSeeOthers && (
            <FilterField label="Call made by">
              <NeuSelect value={ownerId} onChange={setOwnerId} options={[{ value: '', label: 'Everyone' }, ...((members as any[]) ?? []).map((m: any) => ({ value: m.id, label: m.full_name }))]} style={{ width: '100%' }} />
            </FilterField>
          )}
          <FilterField label="Sort by">
            <div className="flex flex-wrap gap-1.5">
              {([['newest', 'Newest first'], ['oldest', 'Oldest first'], ['longest', 'Longest call'], ['shortest', 'Shortest call']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setSort(k)} className={`pill !py-1 !px-3 !text-xs ${sort === k ? 'active' : ''}`}>{l}</button>
              ))}
            </div>
          </FilterField>
          <FilterField label="Length of call">
            <div className="flex flex-wrap gap-1.5">
              {([['any', 'Any'], ['short', 'Under 30 min'], ['medium', '30–60 min'], ['long', 'Over an hour']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setLength(k)} className={`pill !py-1 !px-3 !text-xs ${length === k ? 'active' : ''}`}>{l}</button>
              ))}
            </div>
          </FilterField>
          <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={onlyChangePending} onChange={(e) => setOnlyChangePending(e.target.checked)} className="accent-brand-500" />
            Only calls with a change waiting for approval
          </label>
          <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} className="accent-brand-500" />
            Only calls that still need details
          </label>
        </FilterMenu>
  );

  return (
    <div className={filterSlot ? 'stack' : 'space-y-5 animate-fade-in'}>
      {filterSlot && createPortal(<>
        <label className="find"><Search className="i w-4 h-4" /><input type="search" placeholder="Search customer or notes" aria-label="Search customer or notes" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        {filterMenu}
      </>, filterSlot)}
      {monthSlot && createPortal(deskMonth, monthSlot)}

      {/* Calls that came from tasks and still need their owner's details */}
      {needMyDetails.length > 0 && (
        <div className="neu-card">
          <div className="flex flex-wrap items-center gap-2 mb-2.5">
            <span className="tile tile-amber !w-8 !h-8 !rounded-xl"><Hourglass className="w-4 h-4" /></span>
            <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>{needMyDetails.length} call{needMyDetails.length === 1 ? '' : 's'} need{needMyDetails.length === 1 ? 's' : ''} your details</p>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>These were tasks before — add what happened and how long it went.</span>
          </div>
          <ul className="space-y-1.5">
            {needMyDetails.slice(0, 5).map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-xl px-3 py-1.5" style={{ background: 'var(--surface-2)' }}>
                <span className="text-sm font-semibold flex-1 min-w-0 break-words" style={{ color: 'var(--text-primary)' }}>{c.customer_name}</span>
                <span className="text-xs" style={{ color: 'var(--text-faint)' }}>{formatCallDate(c.call_date)}</span>
                <button type="button" onClick={() => setFillCall(c)} className="btn-primary !py-1 !px-3 !text-xs">Add details</button>
              </li>
            ))}
          </ul>
        </div>
      )}


      {/* The numbers for the period */}
      {filterSlot ? (
        <div className="tiles">
          {([['Calls', <CountUp key="n" value={calls.length} />, period === 'month' && isCurrentMonth ? 'this month' : periodName, 'brand', PhoneCall],
            ['Time on calls', formatDuration(totalMinutes), 'in all', 'violet', Clock],
            ['Average length', calls.length ? formatDuration(Math.round(totalMinutes / calls.length)) : '0 min', 'per call', 'green', Zap],
            ['Need details', <CountUp key="p" value={pendingCount} />, 'fill these in', 'amber', AlertTriangle]] as const).map(([label, value, note, color, Icon]) => (
            <div key={label} className="tile" style={{ ['--c' as string]: `var(--${color})` }}>
              <span className="orb"><Icon className="i" /></span>
              <span><b>{value}</b><span className="t">{label}</span><span className="n">{note}</span></span>
            </div>
          ))}
        </div>
      ) : (
      <div className="m-strip grid grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          { label: 'Calls', value: String(calls.length), tone: 'blue', icon: PhoneCall },
          { label: 'Time on calls', value: formatDuration(totalMinutes), tone: 'violet', icon: Clock },
          { label: 'Average length', value: calls.length ? formatDuration(Math.round(totalMinutes / calls.length)) : '—', tone: 'teal', icon: Clock },
          { label: 'Need details', value: String(pendingCount), tone: pendingCount ? 'amber' : 'green', icon: Hourglass },
        ].map((t) => (
          <div key={t.label} className={`tone-${t.tone} rounded-[18px] p-3.5 flex items-center gap-3 min-w-0`} style={{ background: 'var(--tone-soft)' }}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"><t.icon className="w-[1.1rem] h-[1.1rem]" /></span>
            <span className="min-w-0"><span className="block text-xl font-extrabold leading-none tabular-nums">{t.value}</span><span className="block mt-1 text-xs font-semibold break-words">{t.label}</span></span>
          </div>
        ))}
      </div>
      )}

      {!monthSlot && monthBar}

      {calls.length > 0 && rhythm.length > 0 && (
        <section className={filterSlot ? 'card' : 'neu-card'}>
          <header>
            <h2 className="row"><span className="hicon hi-bolt"><Zap className="i" /></span>Call rhythm</h2>
            {filterSlot && canSeeOthers && (
              <select className="field" aria-label="Call made by" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">Everyone</option>
                {((members as any[]) ?? []).map((m: any) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
            )}
          </header>
          <div className="rhythm">
            {rhythm.map((r) => (
              <button key={r.key} type="button" disabled={!r.n} title={`${formatCallDate(r.key)}: ${r.n} call${r.n === 1 ? '' : 's'}`} aria-label={`${formatCallDate(r.key)}: ${r.n} call${r.n === 1 ? '' : 's'}`} onClick={() => setOpenDay(r.key)}>
                <i style={{ height: `${(r.n / busiest) * 100}%` }} /><small>{r.day}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Search + filters: on a computer they sit beside the view tabs */}
      {!filterSlot && (
      <FilterBar>
        <SearchBox value={search} onChange={setSearch} placeholder="Search customer or notes…" />
        {/* phones: these three are in Filters and the month arrows above, so the bar keeps to search + Filters on one line */}
        <div className="filter-chips phone-hide" role="group" aria-label="Quick period">
          <button type="button" aria-pressed={period === 'month' && isCurrentMonth} onClick={() => { setPeriod('month'); setMonth(thisMonth); }} className={`pill ${period === 'month' && isCurrentMonth ? 'active' : ''}`}>This month</button>
          <button type="button" aria-pressed={period === 'month' && sameMonth(month, shiftMonth(thisMonth, -1))} onClick={() => { setPeriod('month'); setMonth(shiftMonth(thisMonth, -1)); }} className={`pill ${period === 'month' && sameMonth(month, shiftMonth(thisMonth, -1)) ? 'active' : ''}`}>Last month</button>
        </div>
        <span className="phone-hide"><FilterSeparator /></span>
        <button type="button" aria-pressed={onlyPending} onClick={() => setOnlyPending(!onlyPending)} className={`phone-hide pill ${onlyPending ? 'active' : ''}`} style={{ padding: '0.32rem 0.8rem', fontSize: '0.78rem' }}>Needs details</button>
        <span className="flex-1" />
        <span className="hidden md:inline text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
          {calls.length} call{calls.length === 1 ? '' : 's'} · {formatDuration(totalMinutes)}{pendingCount ? ` · ${pendingCount} need details` : ''}
        </span>
        {filterMenu}
      </FilterBar>
      )}

      {/* Day-by-day log */}
      {isLoading ? (
        <ContentLoader />
      ) : groups.length === 0 ? (
        <div className="neu-card">
          <EmptyState
            icon={<PhoneCall className="w-8 h-8" style={{ color: 'var(--text-faint)' }} />}
            title="No calls logged here yet"
            subtitle="Use Add call to record a customer call: the day, how long it went and what happened."
          />
        </div>
      ) : filterSlot ? (
        <>
          <div className="stack" ref={days.box}>
            {days.shown.map(([day, dayCalls]) => (
              <section key={day} className="card callday">
                <header>
                  <div className="row">
                    <span className="datebadge"><b>{Number(day.slice(8))}</b>{shortDay(day).split(' ')[1]}</span>
                    <div>
                      <h2>{new Date(day).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })}</h2>
                      <span className="small muted">{dayCalls.length} call{dayCalls.length === 1 ? '' : 's'} · {formatDuration(dayCalls.reduce((n, c) => n + c.duration_minutes, 0))}</span>
                    </div>
                  </div>
                </header>
                <Flow items={dayCalls} size={6} className="list">
                  {(c) => (
                    <div key={c.id} className="item" style={{ ['--cols' as string]: '64px minmax(0,1fr) auto' }}>
                      <span className="dur"><Clock className="i" />{c.duration_minutes}m</span>
                      <div>
                        <button type="button" className="name" onClick={() => setOpenId(c.id)}>{c.customer_name}</button>
                        {c.description && <div className="desc">{c.description}</div>}
                        <div className="row small muted" style={{ marginTop: 6 }}><Avatar name={c.owner.full_name} userId={c.owner_id} size={24} /><FirstName name={c.owner.full_name} /> · {c.department.name}</div>
                        <div className="rowacts row">
                          {c.can_fill_details && <button type="button" className="btn small" onClick={() => setForm({ mode: 'fill', call: c })}><ListTodo className="i" />Add details</button>}
                          {c.can_edit_directly && <button type="button" className="btn small" onClick={() => setForm({ mode: 'edit', call: c })}><Pencil className="i" />Edit</button>}
                          {c.can_request_change && <button type="button" className="btn small" onClick={() => setForm({ mode: 'request', call: c })}><Send className="i" />Request change</button>}
                          {c.can_delete && <button type="button" className="btn small" data-tone="red" onClick={() => void askDelete(c.id)}><X className="i" />Delete</button>}
                        </div>
                      </div>
                      <div>{c.details_pending ? <span className="pill s-on_hold">Details needed</span> : c.pending_change ? <span className="pill s-in_review">Change pending</span> : null}</div>
                    </div>
                  )}
                </Flow>
              </section>
            ))}
          </div>
          {days.bar}
        </>
      ) : (
        <div className="space-y-4">
          {groups.map(([day, dayCalls]) => {
            const [, m, d] = day.split('-').map(Number);
            const dayTotal = dayCalls.reduce((s, c) => s + c.duration_minutes, 0);
            return (
              <section key={day} id={`calls-${day}`} className="neu-card !p-0 overflow-hidden scroll-mt-32">
                <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
                  <span className="call-date"><b>{d}</b><small>{new Date(2000, m - 1, 1).toLocaleString(undefined, { month: 'short' })}</small></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold" style={{ color: 'var(--ink)' }}>{formatCallDate(day, true)}</span>
                    <span className="block text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>{dayCalls.length} call{dayCalls.length === 1 ? '' : 's'} · {formatDuration(dayTotal)}</span>
                  </span>
                </div>
                <div>
                  {dayCalls.map((c) => <CallCard key={c.id} call={c} onOpen={() => setOpenId(c.id)} />)}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {fillCall && <CallFormModal mode={'fill' satisfies CallFormMode} call={fillCall} onClose={() => setFillCall(null)} />}
      {form && <CallFormModal mode={form.mode} call={form.call} onClose={() => setForm(null)} />}
      {openCall && <CallDrawer call={openCall} onClose={() => setOpenId(null)} />}
    </div>
  );
}
