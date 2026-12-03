import { usePersistedState } from '../../lib/utils/usePersisted';

const pad = (n: number) => String(n).padStart(2, '0');

/** The month a task page shows. Remembered as months from the current one, so a page left on "this month" stays on this month. */
export function useMonthView(key: string) {
  const [offset, setOffset] = usePersistedState<number>(key, 0);
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const month = ymd(first).slice(0, 7);
  return {
    month,
    range: { preset: null, start: ymd(first), end: ymd(last) },
    setRange: (r: { start: string }) => {
      const [y, m] = r.start.split('-').map(Number);
      setOffset((y - now.getFullYear()) * 12 + (m - 1 - now.getMonth()));
    },
  };
}
