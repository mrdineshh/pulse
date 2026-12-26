import { useCallback, useEffect, useRef, useState } from 'react';
import { holidayName } from '../lib/holidays/useOrgHolidays';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface NeuDatePickerProps {
  value: string; // 'YYYY-MM-DD' or ''
  onChange: (value: string) => void;
  placeholder?: string;
  min?: string; // 'YYYY-MM-DD'
  max?: string; // 'YYYY-MM-DD'
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** false for a date that must always be set */
  clearable?: boolean;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAY_NAMES = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function formatDisplay(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return iso;
  const dt = new Date(y, m, d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function toIso(y: number, m: number, d: number): string {
  const mm = String(m + 1).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

export function NeuDatePicker({
  value,
  onChange,
  placeholder = 'Select date…',
  min,
  max,
  disabled = false,
  compact = false,
  className = '',
  style,
  clearable = true,
}: NeuDatePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Month and year being browsed in the calendar
  const initialDate = value ? new Date(value) : new Date();
  const [viewYear, setViewYear] = useState(() => (isNaN(initialDate.getFullYear()) ? new Date().getFullYear() : initialDate.getFullYear()));
  const [viewMonth, setViewMonth] = useState(() => (isNaN(initialDate.getMonth()) ? new Date().getMonth() : initialDate.getMonth()));

  // Sync viewed month when opened or when value changes
  useEffect(() => {
    if (value) {
      const parts = value.split('-');
      if (parts.length === 3) {
        const y = Number(parts[0]);
        const m = Number(parts[1]) - 1;
        if (!isNaN(y) && !isNaN(m)) {
          setViewYear(y);
          setViewMonth(m);
        }
      }
    }
  }, [value, open]);

  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    openUpwards: boolean;
    maxHeight: number;
  }>({
    left: 0,
    openUpwards: false,
    maxHeight: 520,
  });

  const updatePosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const calendarWidth = 330; // 23rem at this app size
    const calendarHeight = 392;

    let left = rect.left;
    if (left + calendarWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - calendarWidth - 12);
    }

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpwards = spaceBelow < calendarHeight && spaceAbove > spaceBelow;

    setCoords({
      top: openUpwards ? undefined : Math.round(rect.bottom + 6),
      bottom: openUpwards ? Math.round(window.innerHeight - rect.top + 6) : undefined,
      left: Math.round(left),
      openUpwards,
      // never taller than the room on the side it opens to; the calendar scrolls inside itself instead of running off the window
      maxHeight: Math.max(220, Math.round((openUpwards ? spaceAbove : spaceBelow) - 14)),
    });
  }, []);

  function toggleOpen() {
    if (disabled) return;
    if (!open) {
      updatePosition();
      setOpen(true);
    } else {
      setOpen(false);
    }
  }

  // Handle outside click and scroll/resize repositioning
  useEffect(() => {
    if (!open) return;
    updatePosition();

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }

    function handleScrollOrResize() {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      updatePosition();
    }

    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handleMouseDown);

    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [open, updatePosition]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function selectDate(iso: string) {
    onChange(iso);
    setOpen(false);
  }

  function selectToday() {
    const today = new Date();
    const iso = toIso(today.getFullYear(), today.getMonth(), today.getDate());
    // "Today" must respect the allowed range (e.g. a due date can't be before the start date).
    if ((min && iso < min) || (max && iso > max)) return;
    onChange(iso);
    setOpen(false);
  }

  function clearDate(e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    onChange('');
    setOpen(false);
  }

  // Generate days grid
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayIndex = new Date(viewYear, viewMonth, 1).getDay();
  const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

  const days: Array<{
    dateStr: string;
    dayNum: number;
    isCurrentMonth: boolean;
    isDisabled: boolean;
    isSelected: boolean;
    isToday: boolean;
  }> = [];

  const today = new Date();
  const todayStr = toIso(today.getFullYear(), today.getMonth(), today.getDate());

  // Leading days from previous month
  for (let i = firstDayIndex - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    const m = viewMonth === 0 ? 11 : viewMonth - 1;
    const y = viewMonth === 0 ? viewYear - 1 : viewYear;
    const dateStr = toIso(y, m, d);
    const isDis = Boolean((min && dateStr < min) || (max && dateStr > max));
    days.push({
      dateStr,
      dayNum: d,
      isCurrentMonth: false,
      isDisabled: isDis,
      isSelected: dateStr === value,
      isToday: dateStr === todayStr,
    });
  }

  // Days of current month
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = toIso(viewYear, viewMonth, d);
    const isDis = Boolean((min && dateStr < min) || (max && dateStr > max));
    days.push({
      dateStr,
      dayNum: d,
      isCurrentMonth: true,
      isDisabled: isDis,
      isSelected: dateStr === value,
      isToday: dateStr === todayStr,
    });
  }

  // Trailing days from next month to fill complete grid
  const remaining = 42 - days.length;
  for (let d = 1; d <= remaining; d++) {
    const m = viewMonth === 11 ? 0 : viewMonth + 1;
    const y = viewMonth === 11 ? viewYear + 1 : viewYear;
    const dateStr = toIso(y, m, d);
    const isDis = Boolean((min && dateStr < min) || (max && dateStr > max));
    days.push({
      dateStr,
      dayNum: d,
      isCurrentMonth: false,
      isDisabled: isDis,
      isSelected: dateStr === value,
      isToday: dateStr === todayStr,
    });
  }

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex flex-col ${className}`}
      style={style}
    >
      {/* Trigger: the day, then the month */}
      <button
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        aria-expanded={open}
        aria-label={value ? formatDisplay(value) : placeholder}
        className={`datepill ${value ? 'set' : ''}`}
      >
        <b>{value ? Number(value.slice(8, 10)) : '–'}</b>
        <span className="flex-1 text-left">{value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : placeholder}</span>
        {clearable && value && !disabled && (
          <span role="button" tabIndex={0} onClick={clearDate} onKeyDown={(e) => e.key === 'Enter' && clearDate()} className="pk-x" title="Clear date">
            <X className="w-3 h-3" />
          </span>
        )}
      </button>

      {/* Calendar */}
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-keep-open="true"
            className="pk-pop cal animate-pop-in select-none"
            style={{
              left: `${coords.left}px`,
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              maxHeight: `${coords.maxHeight}px`,
              overflowY: 'auto',
            }}
          >
            <div className="cal-head">
              <span className="cal-title">{MONTH_NAMES[viewMonth]} {viewYear}</span>
              <div className="flex items-center gap-1">
                <button type="button" onClick={prevMonth} className="cal-nav" title="Previous month"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" onClick={nextMonth} className="cal-nav" title="Next month"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>

            <div className="cal-grid cal-dow">
              {WEEKDAY_NAMES.map((w) => <span key={w}>{w}</span>)}
            </div>

            <div className="cal-grid">
              {days.map((d, idx) => {
                if (d.isDisabled) return <span key={idx} className="cal-day off">{d.dayNum}</span>;
                const holiday = holidayName(d.dateStr);
                const dow = new Date(`${d.dateStr}T00:00:00`).getDay();
                const isWeekend = dow === 0 || dow === 6;
                const cls = ['cal-day', d.isSelected ? 'on' : '', !d.isCurrentMonth ? 'out' : '', holiday && !d.isSelected ? 'hol' : '', isWeekend && !holiday ? 'wkd' : '', d.isToday ? 'today' : ''].filter(Boolean).join(' ');
                return (
                  <button key={idx} type="button" onClick={() => selectDate(d.dateStr)} title={holiday ?? (isWeekend ? 'Weekend' : undefined)} className={cls}>
                    {d.dayNum}
                  </button>
                );
              })}
            </div>

            <div className="cal-foot">
              <span className="cal-key"><i /> Holiday</span>
              <span className="flex items-center gap-1.5">
                <button type="button" onClick={() => clearDate()} className="cal-link muted">Clear</button>
                <button type="button" onClick={selectToday} className="cal-link">Today</button>
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

/** A date and a time of day (to the second) as one field: the value is "YYYY-MM-DDTHH:mm:ss" or "". */
export function NeuDateTimePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [day, time = ''] = value ? value.split('T') : ['', ''];
  const clock = time || '00:00:00';
  const withSeconds = (t: string) => (t.length === 5 ? `${t}:00` : t);
  return (
    <div className="flex items-center gap-2">
      <NeuDatePicker value={day} onChange={(d) => onChange(d ? `${d}T${withSeconds(clock)}` : '')} style={{ flex: 1, minWidth: 0 }} />
      <input
        type="time"
        step={1}
        value={clock}
        disabled={!day}
        onChange={(e) => onChange(day ? `${day}T${withSeconds(e.target.value || '00:00:00')}` : '')}
        className="pk-time"
        aria-label="Time of day"
      />
    </div>
  );
}
