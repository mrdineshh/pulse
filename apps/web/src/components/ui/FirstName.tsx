import { useShortName } from '../../lib/names';

/** A person's first name for a tight place; the full name shows when pointed at. */
export function FirstName({ name, fallback = '' }: { name?: string | null; fallback?: string }) {
  const short = useShortName();
  if (!name) return <>{fallback}</>;
  return <span title={name}>{short(name)}</span>;
}
