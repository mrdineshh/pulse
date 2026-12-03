import { countWorkingDays, timeLeftMinutes } from '@taskapp/shared-types';

const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nextKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return keyOf(new Date(y, m - 1, d + 1));
};
const dayDiff = (fromKey: string, toKey: string) => {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
};

export interface DueBadge {
  text: string;
  /** late: past the end date; soon: due today or tomorrow; later: due within a week; none: nothing worth saying */
  tone: 'late' | 'soon' | 'later';
}

/**
 * A short, countable reminder to show under a due date: "2 working days late", "Due in 3h", "Due tomorrow", "Due in 4 working days".
 * `late` is the app's own overdue verdict for the task (it knows holidays, grace days and waived entries), so the number and the red label
 * can never disagree. Finished and cancelled work has no badge.
 */
export function dueBadge(due: string | null | undefined, opts: { closed: boolean; late: boolean; /** how many working days late, as the server counted them */ lateDays?: number | null }, now: Date = new Date()): DueBadge | null {
  if (!due || opts.closed) return null;
  const dueKey = due.slice(0, 10);
  const today = keyOf(now);
  if (opts.late) {
    const n = Math.max(1, opts.lateDays ?? countWorkingDays(nextKey(dueKey), today));
    return { text: `${n} working day${n === 1 ? '' : 's'} late`, tone: 'late' };
  }
  const diff = dayDiff(today, dueKey);
  // past the end date but still inside the day of grace: not overdue yet, but it needs closing
  if (diff < 0) return { text: 'End date passed', tone: 'soon' };
  if (diff === 0) {
    // the same working hours the "h left" chip counts
    const left = timeLeftMinutes({ startKey: today, endKey: today, now }) / 60;
    return { text: left > 0 ? `Due in ${left}h` : 'Due today', tone: 'soon' };
  }
  if (diff === 1) return { text: 'Due tomorrow', tone: 'soon' };
  // further off, only working days are counted: weekends and holidays are not
  const working = countWorkingDays(nextKey(today), dueKey);
  if (working >= 1 && working <= 7) return { text: `Due in ${working} working day${working === 1 ? '' : 's'}`, tone: 'later' };
  return null;
}
