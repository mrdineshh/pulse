import { useMemo } from 'react';
import { Archive, RotateCcw, Trash2 } from 'lucide-react';
import { SearchBox, DateQuickChips, FilterBar } from '../../components/ui/FilterBar';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { askRemoveTask } from '../../lib/askKeepMarks';
import { useArchivedTasks, usePermanentDeleteTask, useUnarchiveTask } from '../../features/tasks/hooks';
import { useDepartments } from '../../features/tasks/hooks';
import { FilterMenu, FilterField } from '../../components/ui/FilterMenu';
import { NeuSelect } from '../../components/NeuSelect';
import { SortTh, useTableSort, SortChips } from '../../components/SortableTable';
import { appConfirm } from '../../components/ConfirmHost';
import { fmtDate } from '../../lib/utils/dates';
import { DateRangeFilter } from '../../components/ui/DateRangeFilter';
import { EMPTY_DATE_FILTER, dateInFilter, isDateFilterActive } from '../../lib/utils/dateFilter';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { Avatar } from '../../components/ui/Avatar';
import { FirstName } from '../../components/ui/FirstName';

/**
 * Archived tasks live in the admin panel: who made each one, who it belonged to, who archived it, when and how, with the choice to restore it or
 * delete it (with or without its marks). (The API sends snake_case names.)
 */
export function ArchivedTasksAdminPage() {
  const { data: departments } = useDepartments();
  const [archivedSearch, setArchivedSearch] = usePersistedState('archived.archivedSearch', '');
  const [archivedDeptId, setArchivedDeptId] = usePersistedState('archived.archivedDeptId', '');
  const [dateFilter, setDateFilter] = usePersistedState('archived.dateFilter', EMPTY_DATE_FILTER('archived'));
  const { data: allArchived, isLoading: archivedLoading } = useArchivedTasks(archivedDeptId || undefined, archivedSearch || undefined);
  const archivedTasks = useMemo(
    () =>
      allArchived?.filter((t: any) => {
        const value = { archived: t.deleted_at, due: t.due_date, start: t.start_date, created: t.created_at, completed: t.completed_at }[dateFilter.field as 'archived' | 'due' | 'start' | 'created' | 'completed'];
        return dateInFilter(value, dateFilter);
      }),
    [allArchived, dateFilter],
  );
  const unarchiveTask = useUnarchiveTask();
  const permanentDeleteTask = usePermanentDeleteTask();
  const { sorted: sortedArchived, sort: archivedSort } = useTableSort<any>(archivedTasks, {
    title: (t) => t.title,
    department: (t) => t.department?.name,
    created: (t) => t.created_by?.full_name,
    assignee: (t) => t.assignee?.full_name,
    archived: (t) => (t.deleted_at ? new Date(t.deleted_at) : null),
  });
  const activeCount = (archivedDeptId ? 1 : 0) + (isDateFilterActive(dateFilter) ? 1 : 0) + (archivedSearch ? 1 : 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Archive className="w-4 h-4" style={{ color: 'var(--brand)' }} />
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Archived Tasks</h2>
          {archivedTasks && <span className="rounded-full border-2 px-2 py-0.5 text-xs font-bold" style={{ borderColor: 'var(--brand)', color: 'var(--text-primary)' }}>{archivedTasks.length}</span>}
        </div>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Restore or delete archived tasks.</p>
      </div>

      <FilterBar>
        <SearchBox value={archivedSearch} onChange={setArchivedSearch} placeholder="Search archived…" />
        <DateQuickChips value={dateFilter} onChange={setDateFilter} keys={['week', 'month', 'lastMonth']} />
        <span className="flex-1" />
        <FilterMenu
          activeCount={activeCount}
          onReset={() => { setArchivedDeptId(''); setDateFilter(EMPTY_DATE_FILTER('archived')); setArchivedSearch(''); }}
          sort={archivedSort}
          sortOptions={[{ key: 'title', label: 'Task title' }, { key: 'department', label: 'Department' }, { key: 'created', label: 'Created by' }, { key: 'assignee', label: 'Assignee' }, { key: 'archived', label: 'Archived date' }]}
        >
          <FilterField label="Department">
            <NeuSelect value={archivedDeptId} onChange={setArchivedDeptId} options={[{ value: '', label: 'All Departments' }, ...(departments ?? []).map((d) => ({ value: d.id, label: d.name }))]} style={{ width: '100%' }} />
          </FilterField>
          <FilterField label="Date">
            <DateRangeFilter value={dateFilter} onChange={setDateFilter} fields={['archived', 'due', 'start', 'created', 'completed']} />
          </FilterField>
        </FilterMenu>
      </FilterBar>

      <section className="neu-card !p-0 overflow-hidden rounded-2xl">
        {archivedLoading ? (
          <ContentLoader compact />
        ) : !archivedTasks || archivedTasks.length === 0 ? (
          <div className="py-12 text-center">
            <Archive className="w-8 h-8 mx-auto mb-2" style={{ color: 'var(--text-faint)', opacity: 0.5 }} />
            <p className="text-sm font-semibold" style={{ color: 'var(--text-muted)' }}>No archived tasks found</p>
            <p className="text-xs mt-1" style={{ color: 'var(--text-faint)' }}>Archived tasks will appear here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <SortChips sort={archivedSort} className="sticky left-0 px-4 py-2" />
            <table className="m-grid neu-table w-full">
              <thead>
                <tr>
                  <SortTh label="Task" sortKey="title" sort={archivedSort} className="pl-5" />
                  <SortTh label="Department" sortKey="department" sort={archivedSort} />
                  <SortTh label="Created by" sortKey="created" sort={archivedSort} />
                  <SortTh label="Assignee" sortKey="assignee" sort={archivedSort} />
                  <SortTh label="Archived" sortKey="archived" sort={archivedSort} />
                  <th>How</th>
                  <th className="text-right pr-5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedArchived.map((t: any) => (
                  <tr key={t.id}>
                    <td className="pl-5 align-top">
                      <span className="font-semibold text-sm break-words leading-snug" style={{ color: 'var(--text-primary)' }}>{t.title}</span>
                      {t.status && (
                        <p className="mt-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>It was <strong style={{ color: 'var(--text-muted)' }}>{t.status.label}</strong> when it was archived</p>
                      )}
                    </td>
                    <td className="align-top"><span className="text-sm break-words leading-snug" style={{ color: 'var(--text-muted)' }}>{t.department?.name ?? '—'}</span></td>
                    <td className="align-top"><span className="inline-flex items-center gap-2 text-sm break-words leading-snug" style={{ color: 'var(--text-muted)' }}>{t.created_by?.full_name ? <Avatar name={t.created_by.full_name} userId={t.created_by.id} size={22} /> : null}{t.created_by?.full_name ?? '—'}</span></td>
                    <td className="align-top"><span className="inline-flex items-center gap-2 text-sm break-words leading-snug" style={{ color: 'var(--text-muted)' }}>{t.assignee?.full_name ? <Avatar name={t.assignee.full_name} userId={t.assignee.id} size={22} /> : null}<FirstName name={t.assignee?.full_name} fallback="Nobody" /></span></td>
                    <td className="align-top whitespace-nowrap">
                      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.deleted_at ? fmtDate(t.deleted_at) : '—'}</span>
                      <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{t.archived_by ? `by ${t.archived_by}` : 'by nobody on record'}</p>
                    </td>
                    <td className="align-top">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{t.archive_reason ?? 'Archived'}</span>
                      {t.deleted_keeps_marks && <p className="text-[11px]" style={{ color: 'var(--t-blue)' }}>Marks kept</p>}
                    </td>
                    <td className="text-right pr-5 align-top">
                      <div className="inline-flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={unarchiveTask.isPending || t.became_call}
                          title={t.became_call ? 'This task became a customer call. Restoring it would count the same work twice.' : 'Put the task back on the boards'}
                          onClick={async () => {
                            if (await appConfirm({ title: 'Restore this task?', message: `"${t.title}" goes back on the boards${t.deleted_keeps_marks ? ' and its kept marks are counted through the task again' : ''}.`, confirmLabel: 'Restore' })) unarchiveTask.mutate(t.id);
                          }}
                          className="btn-neu !py-1 !px-2.5 !text-xs gap-1 disabled:opacity-40"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          type="button"
                          disabled={permanentDeleteTask.isPending}
                          onClick={async () => {
                            const choice = await askRemoveTask({ title: 'Delete this task?', message: `"${t.title}" leaves the archive. Deleting without marks removes it completely and cannot be undone.`, deleting: true });
                            if (choice) permanentDeleteTask.mutate({ taskId: t.id, keepMarks: choice === 'keep' });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border-2 border-red-600 bg-[var(--surface)] hover:bg-red-50 dark:hover:bg-red-950/40 !py-1 !px-2.5 !text-xs font-semibold transition-colors"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <Trash2 className="w-3 h-3 text-red-600" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
