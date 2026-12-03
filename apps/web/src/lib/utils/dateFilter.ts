/**
 * A date filter shared by the task lists: which date to look at (due, start, ...) and a range of calendar days,
 * chosen from a preset ("this week"), a specific month ("month:2026-10") or custom days. Presets are kept by
 * name, not as dates, so a bookmarked link keeps meaning "this week" next week.
 */
export type DateField = 'due' | 'start' | 'created' | 'completed' | 'archived';

export const DATE_FIELD_LABEL: Record<DateField, string> = {
  due: 'Due date',
  start: 'Start date',
  created: 'Created',
  completed: 'Completed',
  archived: 'Archived',
};

export type DateRangeKey = 'today' | 'week' | 'next7' | 'last7' | 'month' | 'lastMonth' | 'nextMonth' | 'last30' | 'quarter' | 'custom' | `month:${string}`;

export const DATE_RANGE_PRESETS: { key: Exclude<DateRangeKey, 'custom' | `month:${string}`>; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'next7', label: 'Next 7 days' },
  { key: 'last7', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'nextMonth', label: 'Next month' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'quarter', label: 'Last 3 months' },
];

export interface DateFilterValue {
  field: DateField;
  range: DateRangeKey | '';
  from: string;
  to: string;
}

export const EMPTY_DATE_FILTER = (field: DateField = 'due'): DateFilterValue => ({ field, range: '', from: '', to: '' });

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthRange = (y: number, m: number) => ({ from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) });

/** The first and last calendar day of the filter (either may be empty = open ended); null when no filter is set. */
export function resolveDateRange(v: DateFilterValue, now = new Date()): { from: string; to: string } | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plusDays = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const key = v.range;
  if (!key) return null;
  if (key === 'custom') {
    if (!v.from && !v.to) return null;
    // a reversed pair is read the way it was meant
    return v.from && v.to && v.from > v.to ? { from: v.to, to: v.from } : { from: v.from, to: v.to };
  }
  if (key.startsWith('month:')) {
    const m = /^(\d{4})-(\d{2})$/.exec(key.slice(6));
    return m ? monthRange(Number(m[1]), Number(m[2]) - 1) : null;
  }
  switch (key) {
    case 'today': return { from: ymd(today), to: ymd(today) };
    case 'week': {
      const monday = plusDays(-((today.getDay() + 6) % 7));
      return { from: ymd(monday), to: ymd(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)) };
    }
    case 'next7': return { from: ymd(today), to: ymd(plusDays(7)) };
    case 'last7': return { from: ymd(plusDays(-6)), to: ymd(today) };
    case 'month': return monthRange(today.getFullYear(), today.getMonth());
    case 'lastMonth': return monthRange(today.getFullYear(), today.getMonth() - 1);
    case 'nextMonth': return monthRange(today.getFullYear(), today.getMonth() + 1);
    case 'last30': return { from: ymd(plusDays(-29)), to: ymd(today) };
    case 'quarter': return { from: ymd(plusDays(-89)), to: ymd(today) };
    default: return null;
  }
}

export function isDateFilterActive(v: DateFilterValue): boolean {
  return resolveDateRange(v) !== null;
}

/** Short text for a chip, e.g. "Due date: This week" or "Created: 3 Nov 2026 – 9 Nov 2026". */
export function describeDateFilter(v: DateFilterValue): string | null {
  const r = resolveDateRange(v);
  if (!r) return null;
  const preset = DATE_RANGE_PRESETS.find((p) => p.key === v.range)?.label;
  const pretty = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  let when = preset;
  if (!when && v.range.startsWith('month:')) when = new Date(`${r.from}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  if (!when) when = r.from && r.to ? (r.from === r.to ? pretty(r.from) : `${pretty(r.from)} – ${pretty(r.to)}`) : r.from ? `from ${pretty(r.from)}` : `until ${pretty(r.to)}`;
  return `${DATE_FIELD_LABEL[v.field]}: ${when}`;
}

/** Query parameters for the task list API. */
export function dateFilterQuery(v: DateFilterValue): { date_field?: string; date_from?: string; date_to?: string } {
  const r = resolveDateRange(v);
  if (!r || v.field === 'archived') return {};
  return { date_field: v.field, date_from: r.from || undefined, date_to: r.to || undefined };
}

/** Does a date (ISO string or Date) fall inside the filter? Used by lists that filter in the browser. */
export function dateInFilter(value: string | Date | null | undefined, v: DateFilterValue): boolean {
  const r = resolveDateRange(v);
  if (!r) return true;
  if (!value) return false;
  const day = ymd(new Date(value));
  return (!r.from || day >= r.from) && (!r.to || day <= r.to);
}

const URL_KEYS = { field: 'date_field', range: 'date_range', from: 'date_from', to: 'date_to' } as const;
export const DATE_FILTER_URL_KEYS = Object.values(URL_KEYS);

export function dateFilterFromParams(p: URLSearchParams, fallbackField: DateField = 'due'): DateFilterValue {
  const field = p.get(URL_KEYS.field) as DateField | null;
  return {
    field: field && field in DATE_FIELD_LABEL ? field : fallbackField,
    range: (p.get(URL_KEYS.range) as DateRangeKey | null) ?? '',
    from: p.get(URL_KEYS.from) ?? '',
    to: p.get(URL_KEYS.to) ?? '',
  };
}

export function writeDateFilterParams(p: URLSearchParams, v: DateFilterValue): URLSearchParams {
  const n = new URLSearchParams(p);
  DATE_FILTER_URL_KEYS.forEach((k) => n.delete(k));
  if (isDateFilterActive(v)) {
    n.set(URL_KEYS.field, v.field);
    n.set(URL_KEYS.range, v.range);
    if (v.range === 'custom') {
      if (v.from) n.set(URL_KEYS.from, v.from);
      if (v.to) n.set(URL_KEYS.to, v.to);
    }
  }
  return n;
}
