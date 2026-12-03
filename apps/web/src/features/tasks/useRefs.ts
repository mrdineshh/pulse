import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isUuid } from '../../lib/utils/taskPath';
import { reportIdFromRef, reportPath, scorecardPath, userSlug, userTimesheetPath } from '../../lib/utils/refs';
import { useReports } from '../reports/hooks';
import { useUsers } from './hooks';

type U = { id: string; email?: string | null; full_name?: string | null };

/**
 * Turns the person in an address ("/scorecard/pardhesh-m", or an older link with the long id) into their id.
 * `loading` is true while a readable address is still being matched. An address with the long id is swapped for the readable one.
 */
export function useUserRef(ref: string | undefined, toPath: (u: U) => string, suffix = '') {
  const { data, isLoading } = useUsers(undefined, true);
  const navigate = useNavigate();
  const users = ((data ?? []) as unknown) as U[];
  const user = ref ? (isUuid(ref) ? users.find((u) => u.id === ref) : users.find((u) => userSlug(u) === ref)) : undefined;
  useEffect(() => {
    if (ref && isUuid(ref) && user) navigate(toPath(user) + suffix, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, user?.id]);
  return { id: ref && isUuid(ref) ? ref : user?.id, user, loading: !!ref && !isUuid(ref) && isLoading };
}

/** Builds readable addresses from a person's id (falls back to the id until the people list is loaded). */
export function useUserPaths() {
  const { data } = useUsers(undefined, true);
  const users = ((data ?? []) as unknown) as U[];
  const find = (id: string) => users.find((u) => u.id === id);
  return {
    scorecardOf: (id: string) => (find(id) ? scorecardPath(find(id)!) : `/scorecard/${id}`),
    timesheetOf: (id: string) => (find(id) ? userTimesheetPath(find(id)!) : `/tasks/timesheet/employees/${id}`),
  };
}

/** The saved report an address points at, and the readable address swap for an older long-id link. */
export function useReportRef(ref: string | undefined, suffix = '') {
  const { data } = useReports();
  const navigate = useNavigate();
  const list = ((data ?? []) as unknown) as { id: string; name: string }[];
  const location = useLocation();
  const hint = (location.state as { reportId?: string } | null)?.reportId;
  const id = reportIdFromRef(ref, list, hint);
  const report = list.find((r) => r.id === id);
  useEffect(() => {
    if (ref && report && location.pathname !== `${reportPath(report, suffix)}`) navigate(reportPath(report, suffix), { replace: true, state: { reportId: report.id } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, report?.id, report?.name]);
  return { id, loading: !!ref && !isUuid(ref) && !id && !data };
}
