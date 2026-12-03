/**
 * Display name for a work location. The office is in Bangalore, so Karnataka, India reads as
 * "Bangalore, India"; any other region falls back to "State, Country".
 */
export function formatRegion(country?: string | null, state?: string | null): string {
  if (!country && !state) return '';
  if (country === 'India' && state === 'Karnataka') return 'Bangalore, India';
  return [state, country].filter(Boolean).join(', ');
}
