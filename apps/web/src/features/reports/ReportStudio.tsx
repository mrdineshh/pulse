import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Download, Plus, Users, X } from 'lucide-react';
import { CountUp } from '../../components/ui/CountUp';
import { Deck } from '../../components/ui/Deck';
import { apiClient } from '../../lib/api-client/client';
import { useSessionStore } from '../../lib/auth/session-store';
import { useDepartments } from '../tasks/hooks';
import { useFilledHours } from '../tasks/useFilledHours';
import { NeuSelect } from '../../components/NeuSelect';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { toast } from '../../lib/toast/toast-store';
import { triggerBlobDownload } from './hooks';
import { BLANK, CHARTS, DIMS, MEASURES, PERIODS, build, dimsOf, personOf, show, titleOf, todayIst, type StudioCall, type StudioConfig, type StudioData, type StudioTask } from './studio';

/** The server sends at most this many tasks or calls in one answer. */
const CAP = 500;
const SLOTS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const STATUS: Record<string, string> = { todo: '#94a3b8', in_progress: '#257de0', in_review: '#00a3a3', on_hold: '#c98500', blocked: '#ec4647', done: '#008a17', cancelled: '#64748b' };

interface Draft { id: string; name: string; cfg: StudioConfig }

// drafts stay in this browser, one list per person
function readDrafts(key: string): Draft[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as Draft[];
  } catch {
    return [];
  }
}

export function ReportStudio({ readOnly }: { readOnly: boolean }) {
  const userId = useSessionStore((s) => s.currentUser?.id) ?? '';
  const key = `pulse.report-drafts.${userId}`;
  const month = useMemo(() => ({ from: `${todayIst().slice(0, 7)}-01`, to: todayIst() }), []);
  const [cfg, setCfg] = useState<StudioConfig>(BLANK);
  const [drafts, setDrafts] = useState<Draft[]>(() => readDrafts(key));
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pickPeople, setPickPeople] = useState(false);

  const m = MEASURES[cfg.measure] ?? MEASURES.finished;
  const hoursWanted = cfg.measure === 'hours' || drafts.some((d) => d.cfg.measure === 'hours');
  const all = useQuery({ queryKey: ['tasks', 'timesheet', 'studio'], queryFn: () => apiClient.tasks.timesheetRows() });
  const thisMonth = useQuery({ queryKey: ['tasks', 'timesheet', 'studio', month], queryFn: () => apiClient.tasks.timesheetRows(month), enabled: hoursWanted });
  const calls = useQuery({ queryKey: ['calls', 'studio'], queryFn: () => apiClient.calls.list() });
  const filled = useFilledHours(hoursWanted ? thisMonth.data : undefined, month);
  const { data: departments } = useDepartments();

  const data: StudioData = useMemo(
    () => ({ rows: (all.data ?? []) as StudioTask[], calls: (calls.data ?? []) as unknown as StudioCall[], departments: departments ?? [] }),
    [all.data, calls.data, departments],
  );
  const dataFor = (c: StudioConfig): StudioData => (c.measure === 'hours' ? { ...data, rows: (filled ?? []) as StudioTask[] } : data);

  if (all.isLoading || calls.isLoading) return <ContentLoader />;
  if (all.isError || calls.isError || (cfg.measure === 'hours' && thisMonth.isError)) return <div className="card">The figures for the charts could not be loaded. Reload the page to try again.</div>;

  const current = dataFor(cfg);
  const r = build(cfg, current);
  const dims = dimsOf(m);
  // a donut is parts of one whole
  const chart = cfg.chart === 'donut' && (r.by || r.mean) ? 'bars' : cfg.chart;
  const cut = (all.data?.length ?? 0) >= CAP || (calls.data?.length ?? 0) >= CAP;
  const waiting = cfg.measure === 'hours' && thisMonth.isLoading;
  const everyone = [...new Set([...data.rows.map((t) => personOf(t as never, MEASURES.finished)), ...data.calls.map((c) => personOf(c as never, MEASURES.calls))])].sort();
  const colour = (s: string, i: number) => (!r.by ? SLOTS[0] : r.by === 'status' ? STATUS[s] ?? '#94a3b8' : s === 'Other' || s === 'Before' ? '#a9b4c6' : SLOTS[i % SLOTS.length]);
  const slices = r.groups.length > 8 ? [...r.groups.slice(0, 7), { k: 'Other', label: 'Other', total: r.groups.slice(7).reduce((n, g) => n + g.total, 0) }] : r.groups;

  const set = (patch: Partial<StudioConfig>) => setCfg((c) => ({ ...c, ...patch }));
  const keep = (list: Draft[]) => {
    setDrafts(list);
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      toast.error('This browser would not keep the draft.');
    }
  };
  const save = (asNew: boolean) => {
    const fresh = asNew || !drafts.some((d) => d.id === open);
    const draft = { id: fresh ? String(Date.now()) : open!, name: name.trim() || titleOf({ ...cfg, group: r.group }), cfg };
    keep(fresh ? [draft, ...drafts] : drafts.map((d) => (d.id === open ? draft : d)));
    setOpen(draft.id);
    setName(draft.name);
    toast.success('Draft saved in this browser');
  };
  const load = (d: Draft | null) => {
    setOpen(d?.id ?? null);
    setName(d?.name ?? '');
    setCfg(d ? { ...BLANK, ...d.cfg } : BLANK);
  };
  const csv = () => {
    const cell = (v: unknown) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
    const lines = [[DIMS[r.group], ...r.names], ...r.groups.map((g) => [g.label, ...g.values.map((v) => (v === null ? '' : Math.round(v * 10) / 10))])];
    triggerBlobDownload(new Blob([lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }), `${cfg.measure}-by-${r.group}-${todayIst()}.csv`);
  };
  const pick = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) => (
    <label className="stack">
      <span>{label}</span>
      <NeuSelect value={value} onChange={onChange} options={options.map(([v, l]) => ({ value: v, label: l }))} style={{ width: '100%' }} />
    </label>
  );
  const toggle = (on: boolean, label: React.ReactNode, onClick: () => void, key?: string) => (
    <button key={key} type="button" className="btn small toggle" aria-pressed={on} onClick={onClick}>{label}</button>
  );
  const nameOf = (s: string, i: number) => (r.by === 'previous' || s === 'Other' ? s : r.by ? r.names[i] : m.label);
  const tip = (g: (typeof r.groups)[number], i: number) => `${g.label}${r.by ? ` · ${nameOf(r.series[i], i)}` : ''}: ${show(g.values[i] ?? 0, m)}`;

  const stacked = chart === 'stack' && !r.mean && r.by !== 'previous';
  const bars = () => {
    const top = r.mean && m.kind === 'pct' ? 100 : Math.max(1, ...r.groups.map((g) => (stacked ? g.values.reduce<number>((t, v) => t + (v ?? 0), 0) : Math.max(...g.values.map((v) => v ?? 0)))));
    const bar = (g: (typeof r.groups)[number], i: number) => <i key={r.series[i]} data-tip={tip(g, i)} style={{ width: `${((g.values[i] ?? 0) / top) * 100}%`, background: colour(r.series[i], i) }} />;
    return (
      <div className="hbars">
        {r.groups.map((g) => (
          <div className="hbar" key={g.k}>
            <span className="hname" title={g.label}>{g.label}</span>
            <div className="htrack">
              {stacked
                ? <div className="hline">{r.series.map((_, i) => (g.values[i] ? bar(g, i) : null))}<b>{show(g.total, m)}</b></div>
                : r.series.map((s, i) => (!r.by || g.values[i] ? <div className="hline" key={s}>{bar(g, i)}<b>{show(g.values[i] ?? 0, m)}</b></div> : null))}
            </div>
          </div>
        ))}
      </div>
    );
  };
  const line = () => {
    const W = 1100, H = 320, L = 40, B = 34, T = 12;
    const top = m.kind === 'pct' ? 100 : Math.max(2, Math.ceil(Math.max(0, ...r.groups.flatMap((g) => g.values.map((v) => v ?? 0))) / 2) * 2);
    const x = (n: number) => L + (r.groups.length < 2 ? (W - L) / 2 : (n * (W - L - 16)) / (r.groups.length - 1));
    const y = (v: number) => T + (H - T - B) * (1 - v / top);
    return (
      <div className="chartscroll">
        <svg className="linechart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={m.label}>
          {[0, 0.5, 1].map((f) => <g key={f}><line className="grid" x1={L} x2={W} y1={y(top * f)} y2={y(top * f)} /><text x={L - 6} y={y(top * f) + 4} textAnchor="end">{show(top * f, m)}</text></g>)}
          {r.series.map((s, i) => <polyline key={s} style={{ stroke: colour(s, i) }} points={r.groups.map((g, n) => `${x(n)},${y(g.values[i] ?? 0)}`).join(' ')} />)}
          {r.series.map((s, i) => r.groups.map((g, n) => <circle key={`${s}${g.k}`} data-tip={tip(g, i)} cx={x(n)} cy={y(g.values[i] ?? 0)} r={5} style={{ fill: colour(s, i) }} />))}
          {r.groups.map((g, n) => (n % Math.ceil(r.groups.length / 12) ? null : <text key={g.k} x={x(n)} y={H - 12} textAnchor="middle">{g.label.slice(0, Math.max(6, Math.floor(90 / r.groups.length)))}</text>))}
        </svg>
      </div>
    );
  };
  const donut = () => {
    const sum = slices.reduce((t, g) => t + g.total, 0) || 1;
    const cols = slices.map((g, i) => (g.label.startsWith('Other') ? '#a9b4c6' : r.group === 'status' ? STATUS[g.k] ?? '#a9b4c6' : SLOTS[i % SLOTS.length]));
    let at = 0;
    return (
      <div className="donut">
        <svg viewBox="0 0 42 42" role="img" aria-label={m.label}>
          {slices.map((g, i) => {
            const part = (g.total / sum) * 100, from = at, seen = Math.max(0.1, part - 0.5);
            at += part;
            return <circle key={g.k} data-tip={`${g.label}: ${show(g.total, m)} (${Math.round(part)}%)`} cx={21} cy={21} r={15.915} style={{ stroke: cols[i] }} strokeDasharray={`${seen} ${100 - seen}`} strokeDashoffset={25 - from} />;
          })}
          <text x={21} y={22.5} textAnchor="middle">{show(sum, m)}</text>
        </svg>
        <div className="stack" style={{ gap: 6 }}>{slices.map((g, i) => <span className="dkey" key={g.k}><i style={{ background: cols[i] }} />{g.label}<b>{show(g.total, m)}</b></span>)}</div>
      </div>
    );
  };
  const table = () => (
    <div className="tbl" style={{ ['--n' as string]: r.series.length }}>
      <div className="tr th"><span>{DIMS[r.group]}</span>{r.series.map((s, i) => <span key={s}>{nameOf(s, i)}</span>)}</div>
      {r.groups.map((g) => (
        <div className="tr" key={g.k}>
          <div data-label={DIMS[r.group]}>{g.label}</div>
          {r.series.map((s, i) => <div key={s} data-label={nameOf(s, i)}><span className="num">{g.values[i] === null ? '—' : show(g.values[i]!, m)}</span></div>)}
        </div>
      ))}
    </div>
  );

  const shelf = (
    <>
      {drafts.map((d) => {
        const t = build({ ...BLANK, ...d.cfg }, dataFor(d.cfg));
        const top = Math.max(1, ...t.groups.map((g) => g.total));
        return (
          <div key={d.id} className={`draft ${d.id === open ? 'on' : ''}`}>
            <button type="button" className="draftopen" onClick={() => load(d)}>
              <span className="thumb" aria-hidden="true">{t.groups.slice(-9).map((g) => <i key={g.k} style={{ height: `${Math.max(6, (g.total / top) * 100)}%` }} />)}</span>
              <b>{d.name}</b>
              <span className="small muted">{titleOf({ ...BLANK, ...d.cfg })} · {PERIODS[d.cfg.period]}</span>
            </button>
            <button type="button" className="btn small" onClick={() => { keep(drafts.filter((x) => x.id !== d.id)); if (open === d.id) load(null); }}><X className="i" />Delete</button>
          </div>
        );
      })}
      <div className="draft fresh">
        <button type="button" className="draftopen" onClick={() => load(null)}><Plus className="i" /><b>New chart</b><span className="small muted">{drafts.length ? 'Start again from blank' : 'Saved drafts show here'}</span></button>
      </div>
    </>
  );

  return (
    <>
      {drafts.length >= 3 ? <Deck className="strip drafts">{shelf}</Deck> : <div className="strip drafts">{shelf}</div>}

      <section className="card studio">
        <div className="ask_">
          {pick('Show', cfg.measure, Object.entries(MEASURES).map(([k, v]) => [k, v.label]), (measure) => set({ measure }))}
          {pick('For each', r.group, dims.map((d) => [d, DIMS[d]]), (group) => set({ group }))}
          {pick('Compared by', r.by, [['', 'Nothing'], ...((m.now || cfg.period === 'all' || ['month', 'week'].includes(r.group) ? [] : [['previous', 'The period before']]) as [string, string][]), ...dims.filter((d) => d !== r.group).map((d) => [d, DIMS[d]] as [string, string])], (by) => set({ by }))}
          {m.now
            ? pick('Period', 'fixed', [['fixed', cfg.measure === 'hours' ? 'This month' : 'As of now']], () => {})
            : pick('Period', cfg.period, Object.entries(PERIODS), (period) => set({ period }))}
          {data.departments.length > 1 && pick('Department', cfg.dept, [['', 'All departments'], ...data.departments.map((d) => [d.id, d.name] as [string, string])], (dept) => set({ dept }))}
        </div>

        <div className="row between">
          <div className="seg" role="group" aria-label="Chart type">
            {Object.entries(CHARTS).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={k === chart} disabled={k === 'donut' && !!(r.by || r.mean)} title={k === 'donut' && (r.by || r.mean) ? 'A donut shows one total split up' : undefined} onClick={() => set({ chart: k })}>{l}</button>
            ))}
          </div>
          <span className="row">
            {!m.calls && toggle(cfg.subtasks, 'Count subtasks', () => set({ subtasks: !cfg.subtasks }))}
            {toggle(pickPeople, <><Users className="i" />Pick people{cfg.people.length ? ` (${cfg.people.length})` : ''}</>, () => setPickPeople((v) => !v))}
          </span>
        </div>
        {pickPeople && (
          <div className="row whopick">
            {everyone.map((p) => toggle(cfg.people.includes(p), p, () => set({ people: cfg.people.includes(p) ? cfg.people.filter((x) => x !== p) : [...cfg.people, p] }), p))}
            {cfg.people.length > 0 && <button type="button" className="btn small" onClick={() => set({ people: [] })}>Everyone</button>}
          </div>
        )}

        <div className="charthead">
          <div>
            <h3>{titleOf({ ...cfg, group: r.group })}</h3>
            <span className="small muted">{m.now ? (cfg.measure === 'hours' ? 'This month' : 'As of now') : PERIODS[cfg.period]}</span>
          </div>
          <b className="num bignum">{waiting ? '…' : <CountUp value={show(r.total, m)} />}</b>
        </div>
        {cut && <p className="small" style={{ color: 'var(--t-amber)' }}>Only the first {CAP} tasks or calls could be read, so these totals are not complete.</p>}

        {waiting ? <ContentLoader /> : !r.groups.length ? (
          <p className="small muted" style={{ textAlign: 'center', padding: '40px 0' }}>Nothing to chart. Try a longer period or remove a filter.</p>
        ) : chart === 'table' ? table() : chart === 'donut' ? donut() : (
          <>
            {r.series.length > 1 && <div className="legend">{r.series.map((s, i) => <span key={s}><i style={{ background: colour(s, i) }} />{nameOf(s, i)}</span>)}</div>}
            {chart === 'line' ? line() : bars()}
          </>
        )}

        <div className="row between studiofoot">
          {readOnly ? <span /> : (
            <span className="row">
              <input className="field" placeholder="Name this chart" aria-label="Name this chart" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
              <button type="button" className="btn small primary" onClick={() => save(false)}><Check className="i" />{open ? 'Update draft' : 'Save draft'}</button>
              {open && <button type="button" className="btn small" onClick={() => save(true)}>Save as new</button>}
            </span>
          )}
          <button type="button" className="btn small" disabled={!r.groups.length} onClick={csv}><Download className="i" />Download CSV</button>
        </div>
      </section>
    </>
  );
}
