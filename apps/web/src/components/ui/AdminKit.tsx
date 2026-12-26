import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useTableSort, type SortState } from '../SortableTable';

/** The admin pages in the mock-up's own markup (styles/pulse.css): banner button, filter box, table, pager. */

export const BANNER_SLOT = 'adm-actions';

/** Puts a page's own buttons on the right of the admin banner. */
export function BannerActions({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(BANNER_SLOT)), []);
  return slot ? createPortal(children, slot) : null;
}

export function FilterBox({ children }: { children: ReactNode }) {
  return <div className="card filterbox"><div className="filterline">{children}</div></div>;
}

export function Find({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="find">
      <Search className="i w-4 h-4" aria-hidden />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </label>
  );
}

/** A drop-down of the filter box; the first choice (value '') is its own name. */
export function Pick({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: [string, string][] }) {
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function SortPick({ sort, options }: { sort: SortState; options: [string, string][] }) {
  return <Pick value={sort.key ?? ''} onChange={(k) => { if (k && k !== sort.key) sort.toggle(k); }} label="Sort by" options={options} />;
}

export function Empty({ children, title = 'Nothing to show' }: { children: ReactNode; title?: string }) {
  return <div className="empty greet"><b>{title}</b>{children}</div>;
}

/** `k` sorts through the page's own `sort`; `v` alone lets the table sort itself by that value. */
export interface Col<T> { label: string; k?: string; v?: (row: T) => string | number | null | undefined; cell: (row: T) => ReactNode }

export function Tbl<T>({ cols, rows, rowKey, sort, none = 'Nothing here yet.', size, dim, onReorder }: { cols: Col<T>[]; rows: T[]; rowKey: (row: T) => string; sort?: SortState; none?: ReactNode; size?: number; dim?: (row: T) => boolean; onReorder?: (ids: string[]) => unknown }) {
  const [page, setPage] = useState(1);
  const own = useTableSort<T>(rows, Object.fromEntries(cols.filter((c) => c.v).map((c) => [c.label, c.v!])));
  const by = sort ?? own.sort;
  const list = sort ? rows : own.sorted;
  const pages = size ? Math.max(1, Math.ceil(rows.length / size)) : 1;
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const shown = size ? list.slice((page - 1) * size, page * size) : list;
  const table = useRef<HTMLDivElement>(null);
  const reorder = useRef(onReorder);
  reorder.current = onReorder;
  const draggable = Boolean(onReorder) && !by.key;
  useEffect(() => {
    const el = table.current;
    if (!el || !draggable) return;
    // fired by lib/motion/pulse.ts after a row is dropped in a new place
    const dropped = () => {
      const lines = [...el.querySelectorAll('.tr:not(.th)')] as HTMLElement[];
      const ids = [...lines].sort((a, b) => Number(a.style.order) - Number(b.style.order)).map((r) => r.dataset.note!);
      // once saved (or refused) the data decides the order again, not the leftover drag position
      void Promise.resolve(reorder.current?.(ids)).finally(() => lines.forEach((r) => { r.style.order = ''; }));
    };
    el.addEventListener('reordered', dropped);
    return () => el.removeEventListener('reordered', dropped);
  }, [draggable, rows.length]);
  if (rows.length === 0) return <Empty>{none}</Empty>;
  return (
    <>
      <div ref={table} className={`tbl${draggable ? ' orderable' : ''}`} style={{ '--n': cols.length - 1 } as CSSProperties}>
        <div className="tr th">
          {cols.map((c, i) => {
            const k = sort ? c.k : c.v && c.label;
            return (
              <span key={i}>
                {k ? <button type="button" onClick={() => by.toggle(k)}>{c.label} {by.key === k ? (by.dir === 'asc' ? '↑' : '↓') : '↕'}</button> : c.label}
              </span>
            );
          })}
        </div>
        {shown.map((r) => (
          <div key={rowKey(r)} data-note={rowKey(r)} className="tr" style={dim?.(r) ? { opacity: 0.65 } : undefined}>
            {cols.map((c, i) => <div key={i} data-label={c.label}>{c.cell(r)}</div>)}
          </div>
        ))}
      </div>
      {size && <Pager page={page} size={size} total={rows.length} onPage={setPage} />}
    </>
  );
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (page: number) => void }) {
  if (total <= size) return null;
  return (
    <div className="row between pager">
      <button type="button" className="btn small" onClick={() => onPage(page - 1)} disabled={page <= 1}><ChevronLeft className="i w-4 h-4" />Previous</button>
      <span className="small muted">{(page - 1) * size + 1} to {Math.min(total, page * size)} of {total.toLocaleString('en-IN')}</span>
      <button type="button" className="btn small" onClick={() => onPage(page + 1)} disabled={page * size >= total}>Next<ChevronRight className="i w-4 h-4" /></button>
    </div>
  );
}
