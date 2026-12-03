import { useCallback, useMemo, useState } from 'react';

export type SortDir = 'asc' | 'desc';
export type SortValue = string | number | boolean | Date | null | undefined;

/**
 * Client-side sorting for a table: one accessor per sortable column. Clicking the same column again flips the direction;
 * empty values always go last. Text sorts naturally ("Task 2" before "Task 10") and ignores case.
 */
export function useSort<T, K extends string>(
  rows: readonly T[],
  accessors: Record<K, (row: T) => SortValue>,
  initial?: { key: K; dir: SortDir },
) {
  const [key, setKey] = useState<K | null>(initial?.key ?? null);
  const [dir, setDir] = useState<SortDir>(initial?.dir ?? 'asc');

  const toggle = useCallback(
    (next: K, firstDir: SortDir = 'asc') => {
      if (key === next) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      else {
        setKey(next);
        setDir(firstDir);
      }
    },
    [key],
  );

  const sorted = useMemo(() => {
    if (!key) return [...rows];
    const get = accessors[key];
    const factor = dir === 'asc' ? 1 : -1;
    const norm = (v: SortValue): string | number | null => {
      if (v === null || v === undefined || v === '') return null;
      if (v instanceof Date) return v.getTime();
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    };
    return [...rows].sort((a, b) => {
      const x = norm(get(a));
      const y = norm(get(b));
      if (x === null && y === null) return 0;
      if (x === null) return 1; // empty always last, whichever way it is sorted
      if (y === null) return -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * factor;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * factor;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, key, dir]);

  return { sorted, sortKey: key, sortDir: dir, toggle };
}
