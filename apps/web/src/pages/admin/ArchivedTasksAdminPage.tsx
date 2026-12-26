import { useMemo, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { FilterBox, Find, Pick, SortPick, Tbl } from '../../components/ui/AdminKit';
import { usePersistedState } from '../../lib/utils/usePersisted';
import { askRemoveTask } from '../../lib/askKeepMarks';
import { useArchivedTasks, usePermanentDeleteTask, useUnarchiveTask } from '../../features/tasks/hooks';
import { useDepartments } from '../../features/tasks/hooks';
import { useTableSort } from '../../components/SortableTable';
import { appConfirm } from '../../components/ConfirmHost';
import { fmtDate } from '../../lib/utils/dates';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { DATE_FIELD_LABEL, EMPTY_DATE_FILTER, dateInFilter, isDateFilterActive } from '../../lib/utils/dateFilter';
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
  const days = dateFilter.range === 'custom' ? dateFilter : { from: '', to: '' };
  const setDays = (from: string, to: string) => setDateFilter({ ...dateFilter, range: from || to ? 'custom' : '', from, to });
  const [createdBy, setCreatedBy] = useState('');
  const [assignee, setAssignee] = useState('');
  const people = (pick: (t: any) => { id: string; full_name: string } | null | undefined): [string, string][] =>
    [...new Map(((allArchived ?? []) as any[]).map(pick).filter(Boolean).map((u) => [u!.id, u!.full_name])).entries()];
  const rows = sortedArchived.filter((t: any) => (!createdBy || t.created_by?.id === createdBy) && (!assignee || t.assignee?.id === assignee));
  const filtering = Boolean(archivedSearch || archivedDeptId || createdBy || assignee || isDateFilterActive(dateFilter));
  const person = (u: { id: string; full_name: string } | null | undefined, none: string) => u?.full_name
    ? <span className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={u.full_name} userId={u.id} size={22} /><FirstName name={u.full_name} /></span>
    : none;

  return (
    <div className="stack">
      <FilterBox>
        <Find value={archivedSearch} onChange={setArchivedSearch} placeholder="Search task title" />
        <Pick value={archivedDeptId} onChange={setArchivedDeptId} label="All departments" options={(departments ?? []).map((d) => [d.id, d.name])} />
        <Pick value={createdBy} onChange={setCreatedBy} label="Created by anyone" options={people((t) => t.created_by)} />
        <Pick value={assignee} onChange={setAssignee} label="Any assignee" options={people((t) => t.assignee)} />
        <select className="field" aria-label="Which date" value={dateFilter.field} onChange={(e) => setDateFilter({ ...dateFilter, field: e.target.value as typeof dateFilter.field })}>
          {(['archived', 'due', 'start', 'created', 'completed'] as const).map((f) => <option key={f} value={f}>{DATE_FIELD_LABEL[f]}</option>)}
        </select>
        <span className="dates">
          <span className="range">From<NeuDatePicker value={days.from} max={days.to || undefined} placeholder="Any day" onChange={(v) => setDays(v, days.to)} /></span>
          <span className="range">To<NeuDatePicker value={days.to} min={days.from || undefined} placeholder="Any day" onChange={(v) => setDays(days.from, v)} /></span>
        </span>
        <SortPick sort={archivedSort} options={[['title', 'Title'], ['department', 'Department'], ['created', 'Created by'], ['assignee', 'Assignee'], ['archived', 'Archived date']]} />
        {filtering && <button type="button" className="btn" onClick={() => { setArchivedSearch(''); setArchivedDeptId(''); setCreatedBy(''); setAssignee(''); setDateFilter(EMPTY_DATE_FILTER('archived')); }}>Clear all</button>}
      </FilterBox>

      {archivedLoading ? <ContentLoader compact /> : (
        <Tbl<any>
          rows={rows}
          rowKey={(t) => t.id}
          sort={archivedSort}
          size={10}
          none={filtering ? 'Nothing matches.' : 'Archived tasks will appear here.'}
          cols={[
            { label: 'Task', k: 'title', cell: (t) => <><b>{t.title}</b><div className="small muted">{t.department?.name ?? ''}{t.status ? ` · was ${t.status.label}` : ''}</div></> },
            { label: 'Created by', k: 'created', cell: (t) => person(t.created_by, '–') },
            { label: 'Owner', k: 'assignee', cell: (t) => person(t.assignee, 'Nobody') },
            { label: 'Archived', k: 'archived', cell: (t) => <>{t.deleted_at ? fmtDate(t.deleted_at) : '–'}<div className="small muted">{t.archived_by ? `by ${t.archived_by}` : 'by nobody on record'}</div></> },
            { label: 'How', cell: (t) => <>{t.became_call ? 'Turned into a call' : t.archive_reason ?? 'Archived'}{t.deleted_keeps_marks && <div className="small muted">Marks kept</div>}</> },
            { label: '', cell: (t) => (
              <span className="row">
                <button type="button" className="btn small" disabled={unarchiveTask.isPending || t.became_call} title={t.became_call ? 'This task became a customer call. Restoring it would count the same work twice.' : 'Put the task back on the boards'} onClick={async () => { if (await appConfirm({ title: 'Restore this task?', message: `"${t.title}" goes back on the boards${t.deleted_keeps_marks ? ' and its kept marks are counted through the task again' : ''}.`, confirmLabel: 'Restore' })) unarchiveTask.mutate(t.id); }}><RotateCcw className="i w-4 h-4" />Restore</button>
                <button type="button" className="btn small danger" disabled={permanentDeleteTask.isPending} onClick={async () => { const choice = await askRemoveTask({ title: 'Delete this task?', message: `"${t.title}" leaves the archive. Deleting without marks removes it completely and cannot be undone.`, deleting: true }); if (choice) permanentDeleteTask.mutate({ taskId: t.id, keepMarks: choice === 'keep' }); }}><Trash2 className="i w-4 h-4" />Delete</button>
              </span>
            ) },
          ]}
        />
      )}
    </div>
  );
}
