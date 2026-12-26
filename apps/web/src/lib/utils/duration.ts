/** One way to write minutes as "2h 5m" on every screen. Minutes are rounded first, so a fraction never shows ("2h 3.4m"). */
export function fmtMinutes(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return '0m';
  const mins = Math.round(total);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
