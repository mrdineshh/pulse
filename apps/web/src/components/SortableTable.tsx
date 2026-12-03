import { useCallback, useEffect, useMemo, useState } from 'react';
import { SortBar } from './ui/SortBar';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';

export type SortDir = 'asc' | 'desc';

export interface SortState {
  key: string | null;
  dir: SortDir;
  toggle: (key: string) => void;
  /** The sortable columns, in header order. Each SortTh adds itself, so the quick sort buttons need no separate list. */
  columns?: { key: string; label: string }[];
  register?: (key: string, label: string) => void;
}

type Getter<T> = (row: T) => string | number | boolean | Date | null | undefined;

function compare(a: unknown, b: unknown): number {
  // Empty values always sink to the bottom, whatever the direction (handled by the caller too).
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Click-to-sort for any table: pass the rows plus one getter per sortable column. Clicking a header
 * sorts ascending, again descending, a third time restores the original order. Empty values always
 * sort last.
 */
export function useTableSort<T>(
  rows: readonly T[] | undefined,
  getters: Record<string, Getter<T>>,
  initial?: { key: string; dir: SortDir },
) {
  const [key, setKey] = useState<string | null>(initial?.key ?? null);
  const [dir, setDir] = useState<SortDir>(initial?.dir ?? 'asc');
  const [columns, setColumns] = useState<{ key: string; label: string }[]>([]);
  const register = useCallback((k: string, label: string) => {
    setColumns((cur) => (cur.some((c) => c.key === k && c.label === label) ? cur : [...cur.filter((c) => c.key !== k), { key: k, label }]));
  }, []);

  const sorted = useMemo(() => {
    const list = [...(rows ?? [])];
    const get = key ? getters[key] : undefined;
    if (!get) return list;
    const factor = dir === 'asc' ? 1 : -1;
    return list.sort((x, y) => {
      const a = get(x);
      const b = get(y);
      const aEmpty = a === null || a === undefined || a === '';
      const bEmpty = b === null || b === undefined || b === '';
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      return compare(a, b) * factor;
    });
    // getters are recreated each render by callers; the sort inputs that matter are rows/key/dir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, key, dir]);

  const sort: SortState = {
    key,
    dir,
    columns,
    register,
    toggle: (k: string) => {
      if (key !== k) {
        setKey(k);
        setDir('asc');
      } else if (dir === 'asc') {
        setDir('desc');
      } else {
        setKey(initial?.key ?? null);
        setDir(initial?.dir ?? 'asc');
      }
    },
  };
  return { sorted, sort };
}

/** A table header cell that sorts its column when clicked. Drop-in replacement for <th>. */
export function SortTh({
  label,
  sortKey,
  sort,
  className = '',
  title,
  align = 'left',
}: {
  label: React.ReactNode;
  sortKey: string;
  sort: SortState;
  className?: string;
  title?: string;
  align?: 'left' | 'right' | 'center';
}) {
  const active = sort.key === sortKey;
  const labelText = typeof label === 'string' ? label : typeof title === 'string' ? title : sortKey;
  const { register } = sort;
  useEffect(() => { if (register && labelText.trim()) register(sortKey, labelText); }, [register, sortKey, labelText]);
  const justify = align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';
  return (
    <th
      className={`${className} cursor-pointer select-none`}
      title={title}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => sort.toggle(sortKey)}
        className={`inline-flex w-full items-center gap-1 ${justify} font-[inherit] uppercase tracking-[inherit] hover:text-slate-800 dark:hover:text-slate-100 transition-colors`}
      >
        <span>{label}</span>
        {active ? (
          sort.dir === 'asc' ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />
        ) : (
          <ChevronsUpDown className="w-3 h-3 shrink-0 opacity-40" />
        )}
      </button>
    </th>
  );
}

/**
 * Quick sort buttons for a table: one button per sortable column header. Put it above the table, next to the filters:
 *   <SortChips sort={sort} />
 * Press a button to sort by that column, press it again to reverse, a third time to go back to the original order.
 */
export function SortChips({ sort, className = '', always = false }: { sort: SortState; className?: string; /** card layouts with no column headers keep this row */ always?: boolean }) {
  const columns = sort.columns ?? [];
  // a table's own column headers already sort it, so the extra row of chips is shown only where there are no headers
  if (columns.length === 0 || !always) return null;
  return (
    <SortBar
      className={className}
      options={columns.map((c) => ({ key: c.key, label: c.label }))}
      sortKey={sort.key}
      sortDir={sort.dir}
      onSort={(k) => sort.toggle(k)}
    />
  );
}
