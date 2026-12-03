import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { useSessionStore } from '../../lib/auth/session-store';

const PALETTE = ['#3d5bff', '#7a4fe0', '#12808a', '#d03f5a', '#1f8a64', '#2a7fc9', '#c0498c', '#a8650a'];

function colorFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** Names are compared without regard to case or extra spaces, so a picture is found however the page spells the name. */
const normName = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();

export function initialsOf(name?: string | null) {
  if (!name) return '?';
  return name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';
}

/** Everybody's profile picture, fetched once and shared by every avatar in the app (it refreshes when someone changes theirs). */
export function useAvatarDirectory() {
  const { data } = useQuery({ queryKey: ['avatars'], queryFn: () => apiClient.me.avatars(), staleTime: 2 * 60_000, refetchInterval: 5 * 60_000, retry: false });
  const byName = new Map<string, string>();
  const byId = new Map<string, string>();
  for (const a of data ?? []) { byName.set(normName(a.full_name), a.avatar_url); byId.set(a.id, a.avatar_url); }
  return { byName, byId };
}

/** A round avatar: the person's profile picture when they set one, otherwise their initials (the colour is stable per name). */
export function Avatar({ name, userId, src, size = 28, className = '' }: { name?: string | null; userId?: string | null; src?: string | null; size?: number; className?: string }) {
  const me = useSessionStore((s) => s.currentUser);
  const { byName, byId } = useAvatarDirectory();
  const label = name || 'Unassigned';
  // the signed-in person's own picture is known at once, without waiting for the list
  const own = me && (me.id === userId || (!userId && name && me.full_name === name)) ? (me as { avatar_url?: string | null }).avatar_url : undefined;
  const picture = src ?? own ?? (userId ? byId.get(userId) : undefined) ?? (name ? byName.get(normName(name)) : undefined);
  if (picture) {
    return <img src={picture} alt={label} title={label} className={`inline-block shrink-0 rounded-full object-cover ring-2 ring-white dark:ring-[var(--neu-bg)] ${className}`} style={{ width: size, height: size }} />;
  }
  return (
    <span
      title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white ring-2 ring-white dark:ring-[var(--neu-bg)] ${className}`}
      style={{ width: size, height: size, fontSize: size * 0.4, background: name ? colorFor(name) : 'var(--text-faint)' }}
    >
      {initialsOf(name)}
    </span>
  );
}
