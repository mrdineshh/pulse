import { useShortName } from '../../lib/names';

/** A person's first name for a tight place; the full name shows when pointed at (when it is longer). */
export function FirstName({ name, fallback = '', bare = false }: { name?: string | null; fallback?: string; /** no pointer text: the place around it already explains */ bare?: boolean }) {
  const short = useShortName();
  if (!name) return <>{fallback}</>;
  const text = short(name);
  // pointing at a name that is already whole would only repeat it
  return text === name || bare ? <>{text}</> : <span title={name}>{text}</span>;
}
