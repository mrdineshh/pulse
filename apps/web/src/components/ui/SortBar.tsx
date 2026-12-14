import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { SortDir } from '../../lib/utils/useSort';
import { useIsMobile } from '../../lib/useIsMobile';
import { NeuSelect } from '../NeuSelect';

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
  // on a phone a row of nine buttons would fill the screen: one pick list and one direction button say the same thing
  if (useIsMobile()) {
    return (
      <div className={`flex items-center gap-2 ${className}`} role="group" aria-label="Sort by" data-sortbar>
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          <ArrowUpDown className="w-3 h-3" /> Sort
        </span>
        <NeuSelect
          className="min-w-0 flex-1"
          style={{ width: '100%' }}
          compact
          placeholder="Choose"
          value={sortKey ?? ''}
          options={options.map((o) => ({ value: o.key, label: o.label }))}
          onChange={(key) => { if (key !== sortKey) onSort(key as K, options.find((o) => o.key === key)?.firstDir); }}
        />
        <button
          type="button"
          disabled={!sortKey}
          onClick={() => sortKey && onSort(sortKey)}
          className="nav-icon-btn shrink-0"
          aria-label={sortDir === 'asc' ? 'Sorted low to high: press to reverse' : 'Sorted high to low: press to reverse'}
        >
          {sortDir === 'asc' ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />}
        </button>
      </div>
    );
  }
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} role="group" aria-label="Sort by" data-sortbar>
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
