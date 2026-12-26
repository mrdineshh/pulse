import { taskPath, taskState } from '../../lib/utils/taskPath';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, ListChecks, Plus } from 'lucide-react';
import { useTableSort } from '../../components/SortableTable';
import { BannerActions, Tbl } from '../../components/ui/AdminKit';
import { Popup } from '../../components/ui/Popup';
import { Tiles, type Figure } from '../../components/ui/Tiles';
import { appConfirm } from '../../components/ConfirmHost';
import {
  useCreateSLAPolicy,
  useDeleteSLAPolicy,
  useDepartmentsAdmin,
  usePrioritiesAdmin,
  useSLAPolicies,
  useSLASummary,
  useUpdateSLAPolicy,
} from '../../features/admin/hooks';

/** A working day is 9 hours (9:30 AM to 6:30 PM, Mon-Fri, holidays excluded). */
const DAY = 9 * 60;

/** 90 → "1.5h", 2880 → "2 days". */
function fmtDuration(minutes: number): string {
  if (minutes % DAY === 0) {
    const d = minutes / DAY;
    return `${d} working day${d === 1 ? '' : 's'}`;
  }
  const h = Math.round((minutes / 60) * 10) / 10;
  return `${h}h`;
}

function splitDuration(minutes: number): { value: string; unit: 'hours' | 'days' } {
  if (minutes % DAY === 0) return { value: String(minutes / DAY), unit: 'days' };
  return { value: String(Math.round((minutes / 60) * 100) / 100), unit: 'hours' };
}

function toMinutes(value: string, unit: 'hours' | 'days'): number {
  const n = Number(value);
  return Math.round(n * (unit === 'days' ? DAY : 60));
}

function fmtRemaining(minutes: number): string {
  const abs = Math.abs(minutes);
  const text = abs >= DAY ? `${Math.round((abs / DAY) * 10) / 10}d` : `${Math.round((abs / 60) * 10) / 10}h`;
  return minutes >= 0 ? `${text} left` : `${text} over`;
}

interface FormState {
  id?: string;
  name: string;
  priorityId: string;
  departmentId: string;
  responseValue: string;
  responseUnit: 'hours' | 'days';
  resolutionValue: string;
  resolutionUnit: 'hours' | 'days';
  warnAt: string;
  warnManager: boolean;
  managerAt: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  priorityId: '',
  departmentId: '',
  responseValue: '4',
  responseUnit: 'hours',
  resolutionValue: '3',
  resolutionUnit: 'days',
  warnAt: '80',
  warnManager: true,
  managerAt: '100',
};

/**
 * SLA = how fast work should start (response) and finish (resolution). Policies are matched to every task
 * by priority and department, measured in working time (Mon-Fri, holidays excluded), and escalated to the
 * assignee and their manager as the clock runs down. This page sets the policies and shows how the
 * organisation is doing against them.
 */
export function SLAAdminPage() {
  const { data: policies } = useSLAPolicies(true);
  const { data: departments } = useDepartmentsAdmin();
  const { data: priorities } = usePrioritiesAdmin();
  const { data: summary } = useSLASummary();
  const createPolicy = useCreateSLAPolicy();
  const updatePolicy = useUpdateSLAPolicy();
  const deletePolicy = useDeleteSLAPolicy();

  const [form, setForm] = useState<FormState | null>(null);
  const set = (patch: Partial<FormState>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const priorityName = (id?: string | null) => (id ? (priorities as any[])?.find((p) => p.id === id)?.label ?? 'Priority' : 'All priorities');
  const deptName = (id?: string | null) => (id ? departments?.find((d) => d.id === id)?.name ?? 'Department' : 'All departments');
  const stats = new Map<string, any>((summary?.by_policy ?? []).map((p: any) => [p.policy_id, p]));

  const { sorted: sortedPolicies, sort: policySort } = useTableSort<any>(policies, {
    name: (p) => p.name,
    applies: (p) => `${priorityName(p.priority_id)} ${deptName(p.department_id)}`,
    response: (p) => p.response_time_minutes,
    resolution: (p) => p.resolution_time_minutes,
    met: (p) => stats.get(p.id)?.met_rate,
    active: (p) => p.is_active,
  });
  const { sorted: sortedAttention, sort: attentionSort } = useTableSort<any>(summary?.attention, {
    task: (a) => a.title,
    priority: (a) => a.priority,
    assignee: (a) => a.assignee,
    policy: (a) => a.policy,
    clock: (a) => a.clock,
    used: (a) => a.percent,
    left: (a) => a.remaining_minutes,
  });

  function startEdit(p: any) {
    const resp = splitDuration(p.response_time_minutes);
    const reso = splitDuration(p.resolution_time_minutes);
    const rules: { percent_elapsed: number; notify: string }[] = p.escalation_rules ?? [];
    const warn = rules.find((r) => r.notify === 'assignee');
    const mgr = rules.find((r) => r.notify === 'assignee_manager');
    setForm({
      id: p.id,
      name: p.name,
      priorityId: p.priority_id ?? '',
      departmentId: p.department_id ?? '',
      responseValue: resp.value,
      responseUnit: resp.unit,
      resolutionValue: reso.value,
      resolutionUnit: reso.unit,
      warnAt: String(warn?.percent_elapsed ?? 80),
      warnManager: !!mgr,
      managerAt: String(mgr?.percent_elapsed ?? 100),
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form || !form.name.trim()) return;
    const response = toMinutes(form.responseValue, form.responseUnit);
    const resolution = toMinutes(form.resolutionValue, form.resolutionUnit);
    if (!(response > 0) || !(resolution > 0)) return;
    const rules: { percent_elapsed: number; notify: string }[] = [{ percent_elapsed: Number(form.warnAt) || 80, notify: 'assignee' }];
    if (form.warnManager) rules.push({ percent_elapsed: Number(form.managerAt) || 100, notify: 'assignee_manager' });
    const data = {
      name: form.name.trim(),
      priority_id: form.priorityId || null,
      department_id: form.departmentId || null,
      response_time_minutes: response,
      resolution_time_minutes: resolution,
      escalation_rules: rules,
    };
    if (form.id) await updatePolicy.mutateAsync({ id: form.id, data });
    else await createPolicy.mutateAsync(data);
    setForm(null);
  }

  const t = summary?.totals;
  const figures: Figure[] = [
    { label: 'Tasks tracked', value: t?.tracked ?? '—', note: 'under a policy', color: 'brand', icon: ListChecks },
    { label: 'On track', value: t?.on_track ?? '—', note: 'open, within target', color: 'green', icon: CheckCircle2 },
    { label: 'At risk', value: t?.at_risk ?? '—', note: 'close to the limit', color: 'amber', icon: Clock },
    { label: 'Breached', value: t?.breached ?? '—', note: t?.met_rate != null ? `${t.met_rate}% met` : 'nothing finished yet', color: 'coral', icon: AlertTriangle },
  ];
  const field = (label: string, control: ReactNode) => <label className="stack" style={{ gap: 6 }}><b className="small">{label}</b>{control}</label>;

  return (
    <div className="stack">
      <BannerActions>
        <button type="button" className="btn" onClick={() => setForm({ ...EMPTY_FORM })}><Plus className="i w-4 h-4" />New policy</button>
      </BannerActions>

      <Tiles figures={figures} />

      <section className="card">
        <header><h2 className="row">Needs attention</h2></header>
        <Tbl<any>
          rows={sortedAttention}
          rowKey={(a) => `${a.task_id}-${a.clock}`}
          sort={attentionSort}
          none="Nothing is at risk or breached."
          cols={[
            { label: 'Task', k: 'task', cell: (a) => <Link to={taskPath({ id: a.task_id, title: a.title })} state={taskState({ id: a.task_id })}><b>{a.title}</b></Link> },
            { label: 'Priority', k: 'priority', cell: (a) => a.priority ?? '–' },
            { label: 'Assignee', k: 'assignee', cell: (a) => a.assignee ?? 'Unassigned' },
            { label: 'Policy', k: 'policy', cell: (a) => a.policy },
            { label: 'Clock', k: 'clock', cell: (a) => a.clock },
            { label: 'Time used', k: 'used', cell: (a) => <span className={`chip ${a.state === 'breached' ? 'coral' : 'warn'}`}>{a.percent}%</span> },
            { label: 'Remaining', k: 'left', cell: (a) => fmtRemaining(a.remaining_minutes) },
          ]}
        />
      </section>

      <section className="card">
        <header><h2 className="row">Policies</h2></header>
        {!policies ? <ContentLoader compact /> : (
          <Tbl<any>
            rows={sortedPolicies}
            rowKey={(p) => p.id}
            sort={policySort}
            dim={(p) => !p.is_active}
            none="No SLA policy is set."
            cols={[
              { label: 'Name', k: 'name', cell: (p) => <b>{p.name}</b> },
              { label: 'Applies to', k: 'applies', cell: (p) => `${priorityName(p.priority_id)} · ${deptName(p.department_id)}` },
              { label: 'Response', k: 'response', cell: (p) => fmtDuration(p.response_time_minutes) },
              { label: 'Resolution', k: 'resolution', cell: (p) => fmtDuration(p.resolution_time_minutes) },
              { label: 'Met target', k: 'met', cell: (p) => { const st = stats.get(p.id); return <>{st?.met_rate != null ? `${st.met_rate}%` : '–'}{st && st.open > 0 ? <span className="small muted"> ({st.open} open)</span> : null}</>; } },
              { label: 'Status', k: 'active', cell: (p) => (
                <label className="check"><input type="checkbox" checked={Boolean(p.is_active)} onChange={() => updatePolicy.mutate({ id: p.id, data: { is_active: !p.is_active } })} /><span className="sr">{p.name} is on</span></label>
              ) },
              { label: '', cell: (p) => (
                <span className="row">
                  <button type="button" className="btn small" onClick={() => updatePolicy.mutate({ id: p.id, data: { is_active: !p.is_active } })}>{p.is_active ? 'Pause' : 'Turn on'}</button>
                  <button type="button" className="btn small" onClick={() => startEdit(p)}>Edit</button>
                  <button type="button" className="btn small danger" onClick={async () => { if (await appConfirm({ title: 'Delete this policy?', message: `“${p.name}” will be removed. Tasks that used it are matched to another policy automatically.`, confirmLabel: 'Delete', variant: 'danger' })) deletePolicy.mutate(p.id); }}>Delete</button>
                </span>
              ) },
            ]}
          />
        )}
      </section>

      {form && (
        <Popup title={form.id ? 'Edit policy' : 'New policy'} subtitle="How fast work should start and finish, in working time." onClose={() => setForm(null)}>
          <form onSubmit={save} className="stack">
            {field('Name', <input autoFocus className="field" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Urgent — fast track" />)}
            <div className="formgrid">
              {field('Applies to priority', (
                <select className="field" value={form.priorityId} onChange={(e) => set({ priorityId: e.target.value })}>
                  <option value="">All priorities</option>
                  {((priorities as any[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              ))}
              {field('Applies to department', (
                <select className="field" value={form.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
                  <option value="">All departments</option>
                  {(departments ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              ))}
              {([
                ['Response: start work within', 'responseValue', 'responseUnit'],
                ['Resolution: finish within', 'resolutionValue', 'resolutionUnit'],
              ] as const).map(([label, vKey, uKey]) => (
                <div key={vKey} className="stack" style={{ gap: 6 }}>
                  <b className="small">{label}</b>
                  <span className="row" style={{ flexWrap: 'nowrap' }}>
                    <input type="number" className="field" aria-label={label} style={{ width: 90 }} min={0.25} step={0.25} value={form[vKey]} onChange={(e) => set({ [vKey]: e.target.value } as Partial<FormState>)} />
                    <select className="field" aria-label={`${label}: unit`} value={form[uKey]} onChange={(e) => set({ [uKey]: e.target.value } as Partial<FormState>)}>
                      <option value="hours">hours</option>
                      <option value="days">working days (9h)</option>
                    </select>
                  </span>
                </div>
              ))}
              {field('Warn the assignee at (% of resolution time)', <input type="number" className="field" min={1} max={200} value={form.warnAt} onChange={(e) => set({ warnAt: e.target.value })} />)}
              {field("Tell the assignee's manager at (%)", <input type="number" className="field" min={1} max={200} value={form.managerAt} disabled={!form.warnManager} onChange={(e) => set({ managerAt: e.target.value })} />)}
            </div>
            <label className="check"><input type="checkbox" checked={form.warnManager} onChange={(e) => set({ warnManager: e.target.checked })} /><span><b>Tell the manager too</b></span></label>
            <button type="submit" className="btn primary" disabled={createPolicy.isPending || updatePolicy.isPending}>{form.id ? 'Save policy' : 'Create policy'}</button>
          </form>
        </Popup>
      )}
    </div>
  );
}
