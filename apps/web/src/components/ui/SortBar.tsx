import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { SortDir } from '../../lib/utils/useSort';

export interface SortOption<K extends string> {
  key: K;
  label: string;
  /** Direction used the first time the button is pressed (numbers and dates usually want the biggest / newest first). */
  firstDir?: SortDir;
}

/**
 * A row of quick sort buttons that sits above a table. Press a button to sort by it, press it again to flip the direction.
 * Works with useSort(): <SortBar options={...} sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
 */
export function SortBar<K extends string>({
  options,
  sortKey,
  sortDir,
  onSort,
  className = '',
}: {
  options: SortOption<K>[];
  sortKey: K | null;
  sortDir: SortDir;
  onSort: (key: K, firstDir?: SortDir) => void;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} role="group" aria-label="Sort by">
      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide mr-1" style={{ color: 'var(--text-muted)' }}>
        <ArrowUpDown className="w-3 h-3" /> Sort
      </span>
      {options.map((o) => {
        const active = sortKey === o.key;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onSort(o.key, o.firstDir)}
            aria-pressed={active}
            title={active ? `Sorted ${sortDir === 'asc' ? 'low to high' : 'high to low'}: press to reverse` : `Sort by ${o.label}`}
            className={`pill !py-1 !px-2.5 !text-xs inline-flex items-center gap-1 ${active ? 'active' : ''}`}
          >
            {o.label}
            {active && (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
          </button>
        );
      })}
    </div>
  );
}
