import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useIsMobile } from '../../lib/useIsMobile';
import type { DateRangeResult } from '../../components/DateRangePicker';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Previous / next month arrows: move a whole page one month at a time. */
export function MonthStepper({ value, onChange, allowFuture = false }: { value: DateRangeResult; onChange: (r: DateRangeResult) => void; /** let the arrows go past this month (tasks planned ahead) */ allowFuture?: boolean }) {
  const phone = useIsMobile();
  const [y, m] = value.start.split('-').map(Number); // m is 1-12
  const ymd = (yy: number, mm: number, dd: number) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const lastDay = (yy: number, mm: number) => new Date(yy, mm, 0).getDate();
  const wholeMonth = value.start === ymd(y, m, 1) && value.end.slice(0, 7) === value.start.slice(0, 7);
  const go = (delta: number) => {
    const d = new Date(y, m - 1 + delta, 1);
    const yy = d.getFullYear();
    const mm = d.getMonth() + 1;
    onChange({ preset: null, start: ymd(yy, mm, 1), end: ymd(yy, mm, lastDay(yy, mm)) });
  };
  const now = new Date();
  const isCurrentOrLater = y > now.getFullYear() || (y === now.getFullYear() && m >= now.getMonth() + 1);
  const label = wholeMonth ? `${MONTH_NAMES[m - 1]} ${y}` : 'Custom range';
  const arrow = phone ? 'nav-icon-btn w-8 h-8 disabled:opacity-40' : 'icon-btn disabled:opacity-40';
  return (
    <div className={phone ? 'inline-flex items-center gap-1' : 'row monthnav'} role="group" aria-label="Choose month">
      <button type="button" onClick={() => go(-1)} className={arrow} aria-label="Previous month" title="Previous month"><ChevronLeft className="i w-4 h-4" /></button>
      {phone ? <span className="min-w-[8.5rem] text-center text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{label}</span> : <b>{label}</b>}
      <button type="button" onClick={() => go(1)} disabled={!allowFuture && isCurrentOrLater && wholeMonth} className={arrow} aria-label="Next month" title="Next month"><ChevronRight className="i w-4 h-4" /></button>
    </div>
  );
}
