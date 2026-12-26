// The figures behind the chart studio on the Reports page: worked out in the browser from the tasks and calls this person may see.

import { countedFinishDay } from '@taskapp/shared-types';

export interface StudioTask {
  assignee_name: string | null;
  department_id: string | null;
  department_name: string | null;
  status: { category: string; isReviewStatus?: boolean; is_review_status?: boolean; requiresHoldReason?: boolean; requires_hold_reason?: boolean } | null;
  priority: { label: string } | null;
  due_date: string | null;
  effective_due_date?: string | null;
  created_at: string;
  start_date?: string | null;
  completed_at?: string | null;
  is_overdue?: boolean;
  is_group?: boolean;
  /** null on a group project's own tasks, so only real subtasks carry it */
  parent_title?: string | null;
  total_logged_minutes: number;
  from_subtasks?: boolean;
}
export interface StudioCall {
  owner?: { full_name: string } | null;
  department_id?: string | null;
  customer_name: string;
  call_date: string;
  duration_minutes: number;
}
export interface StudioData {
  rows: StudioTask[];
  calls: StudioCall[];
  departments: { id: string; name: string }[];
}

type Row = StudioTask & StudioCall;
interface Measure { label: string; on?: (r: Row) => string; keep?: (r: Row) => boolean; val?: (r: Row) => number; kind?: 'pct' | 'avg'; unit?: string; now?: boolean; calls?: boolean }

const ist = (at: string | null | undefined) => (at ? new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(0, 10) : '');
export const todayIst = () => ist(new Date().toISOString());
const dueOf = (t: StudioTask) => (t.effective_due_date ?? t.due_date ?? '').slice(0, 10);
const shift = (month: string, by: number) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + by, 1)).toISOString().slice(0, 7);

export function stageOf(s: StudioTask['status']): string {
  if (!s) return 'todo';
  if (s.category === 'done' || s.category === 'cancelled') return s.category;
  if (s.isReviewStatus || s.is_review_status) return 'in_review';
  if (s.requiresHoldReason || s.requires_hold_reason) return 'on_hold';
  return s.category;
}
export const STAGE_LABEL: Record<string, string> = { todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review', on_hold: 'On Hold', blocked: 'Blocked', done: 'Completed', cancelled: 'Cancelled' };
const closed = (t: StudioTask) => ['done', 'cancelled'].includes(stageOf(t.status));
const done = (t: StudioTask) => stageOf(t.status) === 'done' && !!t.completed_at;
// the month a finish counts in: the same rule as the Timeline and the scorecard
const finishDay = (t: StudioTask) => countedFinishDay(ist(t.completed_at), dueOf(t));
// work entered late is finished before it was created: measure from when it started
const beganAt = (t: StudioTask) => Math.min(Date.parse(t.created_at), Date.parse(t.start_date ?? t.created_at));

// on: the day a row belongs to (none = "as of now"); val: what it adds
export const MEASURES: Record<string, Measure> = {
  due: { label: 'Tasks by end date', on: dueOf },
  created: { label: 'Tasks created', on: (t) => ist(t.created_at) },
  finished: { label: 'Tasks finished', on: finishDay, keep: done },
  ontime: { label: 'Finished on time', on: finishDay, keep: (t) => done(t) && !!dueOf(t), val: (t) => (ist(t.completed_at) <= dueOf(t) ? 100 : 0), kind: 'pct' },
  days: { label: 'Days taken to finish', on: finishDay, keep: done, val: (t) => Math.max(0, (Date.parse(t.completed_at!) - beganAt(t)) / 86_400_000), kind: 'avg' },
  open: { label: 'Open tasks now', keep: (t) => !closed(t), now: true },
  overdue: { label: 'Overdue now', keep: (t) => !closed(t) && !!t.is_overdue, now: true },
  // (the rows handed over for this one carry this month's hours)
  hours: { label: 'Hours this month', keep: (t) => !t.from_subtasks && t.total_logged_minutes > 0, val: (t) => t.total_logged_minutes / 60, now: true, unit: ' h' },
  calls: { label: 'Customer calls', on: (c) => ist(c.call_date), calls: true },
  callhours: { label: 'Hours on calls', on: (c) => ist(c.call_date), val: (c) => c.duration_minutes / 60, calls: true, unit: ' h' },
};
export const DIMS: Record<string, string> = { person: 'Person', department: 'Department', status: 'Status', priority: 'Priority', type: 'Task or subtask', month: 'Month', week: 'Week', customer: 'Customer' };
const TASK_DIMS = ['person', 'department', 'status', 'priority', 'type', 'month', 'week'];
const CALL_DIMS = ['person', 'department', 'customer', 'month', 'week'];
const TIMED = ['month', 'week'];
export const PERIODS: Record<string, string> = { month: 'This month', last: 'Last month', q: 'Last 3 months', half: 'Last 6 months', year: 'This year', all: 'All time' };
export const CHARTS: Record<string, string> = { bars: 'Bars', stack: 'Stacked', line: 'Line', donut: 'Donut', table: 'Table' };

export interface StudioConfig { measure: string; group: string; by: string; period: string; chart: string; dept: string; people: string[]; subtasks: boolean }
export const BLANK: StudioConfig = { measure: 'finished', group: 'person', by: '', period: 'q', chart: 'bars', dept: '', people: [], subtasks: true };

export function range(period: string, now = todayIst()): [string, string] {
  const m = now.slice(0, 7);
  if (period === 'all') return ['', '9'];
  if (period === 'year') return [`${m.slice(0, 4)}-01-01`, `${m.slice(0, 4)}-12-31`];
  const [a, b] = ({ month: [0, 0], last: [-1, -1], q: [-2, 0], half: [-5, 0] } as Record<string, number[]>)[period] ?? [0, 0];
  return [`${shift(m, a)}-01`, `${shift(m, b)}-31`];
}
// the same length of time just before
function before(period: string, now: string): [string, string] | null {
  if (period === 'all') return null;
  const [from] = range(period, now);
  const months = ({ month: 1, last: 1, q: 3, half: 6, year: 12 } as Record<string, number>)[period] ?? 1;
  return [`${shift(from.slice(0, 7), -months)}-01`, `${shift(from.slice(0, 7), -1)}-31`];
}
const weekOf = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };

export function personOf(r: Row, m: Measure): string {
  const name = m.calls ? r.owner?.full_name : r.assignee_name;
  // a group project arrives as "A, B": one bucket, never a made-up person, and never counted twice
  return !name ? 'No one yet' : name.includes(', ') ? 'Group projects' : name;
}
function keyOf(dim: string, r: Row, m: Measure, when: string, data: StudioData, now: string): string {
  if (dim === 'person') return personOf(r, m);
  if (dim === 'department') return (m.calls ? data.departments.find((d) => d.id === r.department_id)?.name : r.department_name) ?? 'No department';
  if (dim === 'status') return stageOf(r.status);
  if (dim === 'priority') return r.priority?.label ?? 'No priority';
  if (dim === 'type') return r.parent_title ? 'Subtask' : 'Task';
  if (dim === 'customer') return r.customer_name || 'No name';
  const d = when || now;
  return dim === 'week' ? weekOf(d) : d.slice(0, 7);
}
function labelOf(dim: string, k: string): string {
  if (dim === 'status') return STAGE_LABEL[k] ?? k;
  if (dim === 'person') return ['No one yet', 'Group projects'].includes(k) ? k : k.trim().split(/\s+/)[0];
  if (dim === 'month') return new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  if (dim === 'week') return new Date(`${k}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return k;
}
export const dimsOf = (m: Measure) => (m.calls ? CALL_DIMS : TASK_DIMS).filter((d) => !(m.now && TIMED.includes(d)));

// every week or month from the first to the last, so a quiet one shows as zero
function buckets(dim: string, from: string, to: string) {
  const out: string[] = [];
  for (let d = new Date(`${dim === 'week' ? weekOf(from) : `${from.slice(0, 7)}-01`}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; ) {
    out.push(d.toISOString().slice(0, dim === 'week' ? 10 : 7));
    if (dim === 'week') d.setUTCDate(d.getUTCDate() + 7);
    else d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

type Cell = { sum: number; n: number };
type Line = Map<string, Cell>;

/** Totals by group and series. Sums add up; percentages and averages are taken over the rows of each cell. */
export function build(cfg: StudioConfig, data: StudioData, now = todayIst()) {
  const m = MEASURES[cfg.measure] ?? MEASURES.finished;
  const mean = !!m.kind;
  const dims = dimsOf(m);
  const group = dims.includes(cfg.group) ? cfg.group : 'person';
  const by = cfg.by === 'previous' ? (m.now || cfg.period === 'all' || TIMED.includes(group) ? '' : 'previous') : dims.includes(cfg.by) && cfg.by !== group ? cfg.by : '';
  const deptName = data.departments.find((d) => d.id === cfg.dept)?.name;
  const rows = ((m.calls ? data.calls : data.rows) as Row[]).filter((r) =>
    (m.calls || (!r.is_group && r.status?.category !== 'cancelled' && (cfg.subtasks || !r.parent_title))) &&
    (!cfg.dept || (m.calls ? r.department_id === cfg.dept : r.department_name === deptName)) &&
    (!cfg.people.length || cfg.people.includes(personOf(r, m))) && (!m.keep || m.keep(r)));
  const cells = new Map<string, Line>();
  const add = (r: Row, series: string, when: string) => {
    const g = keyOf(group, r, m, when, data, now);
    let line = cells.get(g);
    if (!line) cells.set(g, (line = new Map()));
    let c = line.get(series);
    if (!c) line.set(series, (c = { sum: 0, n: 0 }));
    c.sum += m.val ? m.val(r) : 1;
    c.n++;
  };
  const within = (span: [string, string]) => rows.filter((r) => { if (m.now) return true; const d = m.on!(r); return !!d && d >= span[0] && d <= span[1]; });
  for (const r of within(range(cfg.period, now))) add(r, by === 'previous' ? 'This period' : by ? keyOf(by, r, m, m.on?.(r) ?? '', data, now) : '', m.on?.(r) ?? '');
  if (by === 'previous') for (const r of within(before(cfg.period, now)!)) add(r, 'Before', m.on!(r));

  const value = (list: Cell[]) => { const sum = list.reduce((n, c) => n + c.sum, 0); const n = list.reduce((a, c) => a + c.n, 0); return mean ? (n ? sum / n : 0) : sum; };
  if (TIMED.includes(group) && cells.size) {
    const [from, to] = range(cfg.period, now);
    const seen = [...cells.keys()].sort();
    const pad = group === 'month' ? '-01' : '';
    const start = from || seen[0] + pad;
    const last = seen[seen.length - 1] + pad;
    // up to today, or further when something is already dated later
    const end = to < now ? to : last > now ? last : now;
    for (const k of buckets(group, start, end)) if (!cells.has(k)) cells.set(k, new Map());
  }
  // compared with the period before, the headline is this period alone
  const own = (line: Line) => (by === 'previous' ? (line.has('This period') ? [line.get('This period')!] : []) : [...line.values()]);
  let groups = [...cells].map(([k, line]) => ({ k, label: labelOf(group, k), line, total: value(own(line)), values: [] as (number | null)[] }));
  groups.sort(TIMED.includes(group) ? (a, b) => a.k.localeCompare(b.k) : (a, b) => b.total - a.total || a.label.localeCompare(b.label));
  const seriesTotals = new Map<string, number>();
  for (const g of groups) for (const [s, c] of g.line) seriesTotals.set(s, (seriesTotals.get(s) ?? 0) + c.sum);
  let series = by === 'previous' ? ['Before', 'This period'] : [...seriesTotals.keys()].sort((a, b) => (TIMED.includes(by) ? a.localeCompare(b) : seriesTotals.get(b)! - seriesTotals.get(a)!));
  // never more colours than can be told apart, nor more rows than can be read: the rest become "Other"
  const merge = (lines: Line[]) => lines.reduce<Line>((all, line) => { for (const [s, c] of line) { const t = all.get(s) ?? { sum: 0, n: 0 }; all.set(s, { sum: t.sum + c.sum, n: t.n + c.n }); } return all; }, new Map());
  if (series.length > 8) {
    const rest = series.slice(7);
    for (const g of groups) {
      const other = merge(rest.filter((s) => g.line.has(s)).map((s) => new Map([['Other', g.line.get(s)!]])));
      rest.forEach((s) => g.line.delete(s));
      if (other.size) g.line.set('Other', other.get('Other')!);
    }
    series = [...series.slice(0, 7), 'Other'];
  }
  if (!TIMED.includes(group) && groups.length > 12) {
    const rest = merge(groups.slice(11).map((g) => g.line));
    groups = [...groups.slice(0, 11), { k: 'Other', label: `Other (${groups.length - 11})`, line: rest, total: value(own(rest)), values: [] }];
  }
  for (const g of groups) g.values = series.map((s) => (g.line.has(s) ? value([g.line.get(s)!]) : mean ? null : 0)); // no data is not 0%
  const name = (s: string) => (by === 'previous' || s === 'Other' ? s : by ? labelOf(by, s) : m.label);
  return { m, group, by, series, names: series.map(name), groups, total: value(groups.flatMap((g) => own(g.line))), mean };
}

export const show = (v: number, m: Measure) => (m.kind === 'pct' ? `${Math.round(v)}%` : String(Math.round(v * 10) / 10)) + (m.unit ?? '');
export const titleOf = (c: StudioConfig) => `${MEASURES[c.measure]?.label ?? ''} by ${(DIMS[c.group] ?? '').toLowerCase()}`;
