import { PAST_ENTRY_WINDOW_DAYS, countWorkingDays, subtractWorkingDays } from '@taskapp/shared-types';

export { PAST_ENTRY_WINDOW_DAYS };

/** The earliest date a task, subtask or call can start or take place: today minus the window (YYYY-MM-DD). Earlier than this cannot be added. */
export function earliestPastDate(): string {
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return subtractWorkingDays(todayUtc, PAST_ENTRY_WINDOW_DAYS).toISOString().slice(0, 10);
}

/** The latest day a person may extend their own end date to: three working days after it. */
export function lastExtensionDay(end: string): string {
  const from = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000);
  let last = end;
  for (let n = 0; n < 40; n++) {
    const day = new Date(from.getTime() + n * 86_400_000);
    if (countWorkingDays(from, day) > 3) break;
    last = day.toISOString().slice(0, 10);
  }
  return last;
}
