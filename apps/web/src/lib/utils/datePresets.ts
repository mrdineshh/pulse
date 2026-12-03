/** Date ranges offered by the timesheet and employee pages, always in the viewer's local calendar. */
export type DatePreset = 'week' | 'month' | 'lastMonth' | 'last30' | 'quarter' | 'all';

export const DATE_PRESETS: DatePreset[] = ['week', 'month', 'lastMonth', 'last30', 'quarter', 'all'];

export const DATE_PRESET_LABEL: Record<DatePreset, string> = {
  week: 'This Week',
  month: 'This Month',
  lastMonth: 'Last Month',
  last30: 'Last 30 Days',
  quarter: 'Last 3 Months',
  all: 'All Time',
};

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function presetRange(preset: DatePreset): { from: string; to: string } | null {
  if (preset === 'all') return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysAgo = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
  switch (preset) {
    case 'week':
      // Monday of this week up to today
      return { from: ymd(daysAgo((today.getDay() + 6) % 7)), to: ymd(today) };
    case 'month':
      return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(today) };
    case 'lastMonth':
      return { from: ymd(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: ymd(new Date(today.getFullYear(), today.getMonth(), 0)) };
    case 'last30':
      return { from: ymd(daysAgo(29)), to: ymd(today) };
    case 'quarter':
      return { from: ymd(daysAgo(89)), to: ymd(today) };
  }
}
