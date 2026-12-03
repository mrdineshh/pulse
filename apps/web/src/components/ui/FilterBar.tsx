import { Search } from 'lucide-react';
import {
  DATE_RANGE_PRESETS,
  type DateFilterValue,
  type DateRangeKey,
} from '../../lib/utils/dateFilter';

/** The row above every list: a short search box, quick filter chips, then the Filters button (children). */
export function FilterBar({ children }: { children: React.ReactNode }) {
  return <div className="filter-bar">{children}</div>;
}

/** A short search box (about 16rem wide) with the magnifier inside. */
export function SearchBox({ value, onChange, placeholder = 'Search…', label }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  return (
    <div className="filter-search">
      <Search aria-hidden="true" />
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label ?? placeholder} />
    </div>
  );
}

/** Quick filter chips. Clicking the chip that is already on turns it off again (when `allowOff`). */
export function QuickChips<T extends string>({
  options,
  value,
  onChange,
  allowOff = true,
  label,
}: {
  options: { key: T; label: string }[];
  value: T | '';
  onChange: (next: T | '') => void;
  allowOff?: boolean;
  label?: string;
}) {
  return (
    <div className="filter-chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value === o.key;
        return (
          <button key={o.key} type="button" aria-pressed={on} className={`pill ${on ? 'active' : ''}`} onClick={() => onChange(on && allowOff ? '' : o.key)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function FilterSeparator() {
  return <span className="filter-sep" aria-hidden="true" />;
}

const QUICK_DATES: DateRangeKey[] = ['today', 'week', 'month', 'lastMonth'];

/** Quick date chips (today, this week, this month, last month) for the pages that use the shared date filter. */
export function DateQuickChips({ value, onChange, keys = QUICK_DATES }: { value: DateFilterValue; onChange: (next: DateFilterValue) => void; keys?: DateRangeKey[] }) {
  const options = DATE_RANGE_PRESETS.filter((p) => keys.includes(p.key)).map((p) => ({ key: p.key as string, label: p.label }));
  return (
    <QuickChips
      label="Quick dates"
      options={options}
      value={(value.range as string) ?? ''}
      onChange={(k) => onChange({ ...value, range: (k || '') as DateRangeKey | '', from: '', to: '' })}
    />
  );
}
