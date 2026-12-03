import { NeuSelect } from '../NeuSelect';
import { NeuDatePicker } from '../NeuDatePicker';
import { fmtYmd } from '../../lib/utils/dates';
import {
  DATE_FIELD_LABEL,
  DATE_RANGE_PRESETS,
  isDateFilterActive,
  resolveDateRange,
  type DateField,
  type DateFilterValue,
} from '../../lib/utils/dateFilter';

/**
 * The body of a "Date" filter inside a FilterMenu: which date to filter on, quick ranges (today, this week, next
 * 7 days, last month ...), one specific month, or custom days.
 */
/** The last 24 months and the next 3, newest first, as "November 2026". */
function monthOptions(): { value: string; label: string }[] {
  const now = new Date();
  const out: { value: string; label: string }[] = [];
  for (let k = 3; k >= -24; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1);
    out.push({ value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) });
  }
  return out;
}

export function DateRangeFilter({
  value,
  onChange,
  fields,
}: {
  value: DateFilterValue;
  onChange: (next: DateFilterValue) => void;
  fields: DateField[];
}) {
  const resolved = resolveDateRange(value);
  const monthValue = value.range.startsWith('month:') ? value.range.slice(6) : '';
  const custom = value.range === 'custom';
  const pill = (active: boolean) => `pill !py-1 !px-3 !text-xs ${active ? 'active' : ''}`;

  return (
    <div className="space-y-2.5">
      {fields.length > 1 && (
        <NeuSelect
          value={value.field}
          onChange={(v) => onChange({ ...value, field: v as DateField })}
          options={fields.map((f) => ({ value: f, label: DATE_FIELD_LABEL[f] }))}
          style={{ width: '100%' }}
        />
      )}
      <div className="flex flex-wrap gap-1.5">
        {DATE_RANGE_PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => onChange({ ...value, range: value.range === p.key ? '' : p.key, from: '', to: '' })}
            className={pill(value.range === p.key)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        <div>
          <div className="section-label">Specific month</div>
          <NeuSelect
            value={monthValue}
            onChange={(v) => onChange({ ...value, range: v ? `month:${v}` : '', from: '', to: '' })}
            options={[{ value: '', label: 'Any month' }, ...monthOptions()]}
            placeholder="Any month"
            style={{ width: '100%' }}
          />
        </div>
        <div>
          <div className="section-label">Custom days</div>
          <div className="flex items-center gap-1.5">
            <NeuDatePicker
              compact
              value={custom ? value.from : ''}
              max={custom && value.to ? value.to : undefined}
              placeholder="From"
              onChange={(v) => {
                const to = custom ? value.to : '';
                onChange({ ...value, range: v || to ? 'custom' : '', from: v, to });
              }}
              style={{ width: '100%' }}
            />
            <span aria-hidden>–</span>
            <NeuDatePicker
              compact
              value={custom ? value.to : ''}
              min={custom && value.from ? value.from : undefined}
              placeholder="To"
              onChange={(v) => {
                const from = custom ? value.from : '';
                onChange({ ...value, range: v || from ? 'custom' : '', to: v, from });
              }}
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </div>
      {isDateFilterActive(value) && resolved && (
        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
          {resolved.from ? fmtYmd(resolved.from) : 'any day'} to {resolved.to ? fmtYmd(resolved.to) : 'any day'}
          {' · '}
          <button type="button" onClick={() => onChange({ ...value, range: '', from: '', to: '' })} className="font-semibold hover:underline" style={{ color: 'var(--brand)' }}>
            Clear dates
          </button>
        </p>
      )}
    </div>
  );
}
