/**
 * Shared date formatting utilities (P6-09 - org locale).
 * The organisation is India-based; we use en-IN locale so dates render as
 * '24 Sep 2026' (day-first) rather than the US default '9/24/2026'.
 */
export const ORG_LOCALE = 'en-IN';

/** Short date: "24 Sep 2026" */
export function fmtDate(iso: string | Date | null | undefined): string {
  if (!iso) return 'Not set';
  try {
    return new Date(iso).toLocaleDateString(ORG_LOCALE, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return String(iso);
  }
}

/** Short date + time: "24 Sep 2026, 14:30" */
export function fmtDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return 'Not set';
  try {
    return new Date(iso).toLocaleString(ORG_LOCALE, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

/**
 * A calendar date as YYYY-MM-DD, read in the user's own time. Never build this with toISOString(): that is UTC, which in India (UTC+5:30)
 * turns "1 November, midnight" into "31 October" and moves a whole day of work into the wrong month.
 */
export function localYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A date written as YYYY-MM-DD shown the Indian way: "04 Nov 2026". */
export function fmtYmd(ymd: string | null | undefined): string {
  if (!ymd) return '';
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(ORG_LOCALE, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The start and end of a period of whole days in India time, as instants the server understands (the score engine counts days in India time). */
export function istRangeIso(startYmd: string, endYmd: string): { start: string; end: string } {
  return {
    start: new Date(`${startYmd}T00:00:00+05:30`).toISOString(),
    end: new Date(`${endYmd}T23:59:59.999+05:30`).toISOString(),
  };
}

/** Today's date in the user's local timezone as YYYY-MM-DD (not the UTC date `toISOString` gives). */
export function todayLocalISO(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** The YYYY-MM-DD part of a date-only value stored as UTC midnight (what the date pickers expect). */
export function toDateInputValue(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : '';
}
