import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from './api-client/client';

/**
 * Where there is little room a person is shown by their first name. Initials in front ("D S Kumar") are skipped, and when two people share a
 * first name the next letter is added ("Priya S", "Priya M"). The full name stays on profiles, in people pickers and in the Admin console.
 */
const words = (full: string) => full.trim().split(/\s+/).filter(Boolean);
const letters = (w: string) => w.replace(/[^\p{L}]/gu, '').length;

export function firstNameOf(full: string): string {
  const all = words(full);
  return all.find((w) => letters(w) > 2) ?? all[0] ?? full;
}

export function shortNameIn(full: string, shared: ReadonlySet<string>): string {
  const first = firstNameOf(full);
  if (!shared.has(first.toLowerCase())) return first;
  const all = words(full);
  const next = all.find((w, i) => i !== all.indexOf(first) && letters(w) > 0);
  return next ? `${first} ${next[0].toUpperCase()}` : first;
}

/** The first names more than one person has. */
export function sharedFirstNames(names: string[]): Set<string> {
  const seen = new Map<string, Set<string>>();
  for (const full of names) {
    const key = firstNameOf(full).toLowerCase();
    seen.set(key, (seen.get(key) ?? new Set()).add(full.trim().toLowerCase()));
  }
  return new Set([...seen].filter(([, people]) => people.size > 1).map(([key]) => key));
}

/** Turns a full name (or a list "A B, C D") into the short form used in tight places. */
export function useShortName(): (full: string | null | undefined) => string {
  const { data } = useQuery({ queryKey: ['users', 'all'], queryFn: () => apiClient.users.list({ department_id: undefined, is_active: true }), staleTime: 5 * 60_000 });
  const shared = useMemo(() => sharedFirstNames(((data ?? []) as { full_name: string }[]).map((u) => u.full_name)), [data]);
  return (full) => (full ? full.split(',').map((one) => shortNameIn(one, shared)).join(', ') : '');
}
