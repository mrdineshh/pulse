import { useQuery } from '@tanstack/react-query';
import { setOrgHolidays } from '@taskapp/shared-types';
import { apiClient } from '../api-client/client';

let names = new Map<string, string>();

/** Name of the organisation holiday on a `YYYY-MM-DD` day, if there is one. */
export function holidayName(dateKey: string): string | undefined {
  return names.get(dateKey);
}

/**
 * Loads the organisation holiday calendar (Bangalore, India + any leaves an admin added) once and
 * feeds it to the shared working-day maths, so budgets, progress counters and date pickers all skip
 * the same days. The shared set is filled inside the query function so it is ready before the
 * data reaches any component.
 */
export function useOrgHolidays() {
  return useQuery({
    queryKey: ['org-holidays'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const rows = await apiClient.holidayCalendars.org();
      names = new Map(rows.map((h) => [h.date, h.name]));
      setOrgHolidays(rows.map((h) => h.date));
      return rows;
    },
  });
}
