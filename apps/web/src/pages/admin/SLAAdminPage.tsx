import { taskPath, taskState } from '../../lib/utils/taskPath';
import { ContentLoader } from '../../components/ui/ContentLoader';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, Gauge, Plus, ShieldCheck, Siren } from 'lucide-react';
import { SortTh, useTableSort, SortChips } from '../../components/SortableTable';
import { NeuSelect } from '../../components/NeuSelect';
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

const STATE_STYLE: Record<string, string> = {
  breached: 'border-red-600',
  at_risk: 'border-amber-500',
};

const TONE_BY_COLOR: Record<string, string> = { '#3d5bff': 'blue', '#22a173': 'green', '#e48c0b': 'amber', '#dc2626': 'coral' };
function StatCard({ label, value, hint, icon: Icon, color }: { label: string; value: string | number; hint?: string; icon: typeof Gauge; color: string }) {
  const tone = TONE_BY_COLOR[color] ?? 'blue';
  return (
    <div className={`tone-${tone} rounded-[18px] p-4 flex items-center gap-3 min-w-0`} style={{ background: 'var(--tone-soft)' }}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"><Icon className="h-5 w-5" /></span>
      <div className="min-w-0">
        <p className="text-2xl font-black tabular-nums leading-none">{value}</p>
        <p className="mt-1 text-xs font-bold">{label}</p>
        {hint && <p className="text-[10px] break-words opacity-80">{hint}</p>}
      </div>
    </div>
  );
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
  const unitOptions = [
    { value: 'hours', label: 'hours' },
    { value: 'days', label: 'working days (9h)' },
  ];

  return (
    <div className="space-y-6">
      <p className="text-sm rounded-2xl px-4 py-3" style={{ color: 'var(--ink-2)', background: 'var(--surface)', border: '1px solid var(--line)' }}>
        An SLA sets how fast work should <strong>start</strong> and <strong>finish</strong>.
      </p>

      {/* Health */}
      <div className="m-strip grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Tasks tracked" value={t?.tracked ?? '—'} hint="open + finished in the last 90 days" icon={Gauge} color="#3d5bff" />
        <StatCard label="On track" value={t?.on_track ?? '—'} hint="open, within target" icon={ShieldCheck} color="#22a173" />
        <StatCard label="At risk" value={t?.at_risk ?? '—'} hint="80%+ of the time used" icon={AlertTriangle} color="#e48c0b" />
        <StatCard label="Breached" value={t?.breached ?? '—'} hint={t?.met_rate != null ? `${t.met_rate}% of finished work met its target` : 'open work past its target'} icon={Siren} color="#dc2626" />
      </div>

      {/* Needs attention */}
      <section className="neu-card !p-0 overflow-hidden min-w-0">
        <div className="flex flex-wrap items-center gap-2 px-5 py-3.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <span className="tile tile-amber !w-8 !h-8 !rounded-xl"><AlertTriangle className="h-4 w-4" /></span>
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Needs attention</h2>
          <span className="text-xs" style={{ color: 'var(--text-faint)' }}>open tasks at risk or past their target</span>
        </div>
        {sortedAttention.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm" style={{ color: 'var(--text-muted)' }}>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Nothing is at risk right now.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <SortChips sort={attentionSort} className="sticky left-0 px-4 py-2" />
            <table className="neu-table">
              <thead>
                <tr>
                  <SortTh label="Task" sortKey="task" sort={attentionSort} className="px-4" />
                  <SortTh label="Priority" sortKey="priority" sort={attentionSort} className="px-4" />
                  <SortTh label="Assignee" sortKey="assignee" sort={attentionSort} className="px-4" />
                  <SortTh label="Policy" sortKey="policy" sort={attentionSort} className="px-4" />
                  <SortTh label="Clock" sortKey="clock" sort={attentionSort} className="px-4" />
                  <SortTh label="Time used" sortKey="used" sort={attentionSort} className="px-4" />
                  <SortTh label="Remaining" sortKey="left" sort={attentionSort} className="px-4" />
                </tr>
              </thead>
              <tbody>
                {sortedAttention.map((a: any) => (
                  <tr key={`${a.task_id}-${a.clock}`} className="border-b border-[color:var(--line)] last:border-0">
                    <td className="px-4 font-medium">
                      <Link to={taskPath({ id: a.task_id, title: a.title })} state={taskState({ id: a.task_id })} className="hover:underline">{a.title}</Link>
                    </td>
                    <td className="px-4">{a.priority ?? '—'}</td>
                    <td className="px-4">{a.assignee ?? 'Unassigned'}</td>
                    <td className="px-4 text-[color:var(--ink-3)]">{a.policy}</td>
                    <td className="px-4 capitalize">{a.clock}</td>
                    <td className="px-4">
                      <span className={`inline-flex rounded-full border-2 bg-[var(--surface)] px-2 py-0.5 text-xs font-bold tabular-nums ${STATE_STYLE[a.state] ?? ''}`}>{a.percent}%</span>
                    </td>
                    <td className="px-4 tabular-nums" style={{ color: a.remaining_minutes < 0 ? '#dc2626' : undefined }}>{fmtRemaining(a.remaining_minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Policies */}
      <section className="neu-card space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="tile tile-blue !w-8 !h-8 !rounded-xl"><Clock className="h-4 w-4" /></span>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Policies</h2>
          </div>
          {!form && (
            <button type="button" onClick={() => setForm({ ...EMPTY_FORM })} className="m-extfab btn-primary !py-1.5 !px-3 !text-xs gap-1">
              <Plus className="h-3.5 w-3.5" /> New policy
            </button>
          )}
        </div>

        {form && (
          <form onSubmit={save} className="neu-card !p-4 space-y-4">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{form.id ? 'Edit policy' : 'New policy'}</h3>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Name</label>
                <input autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Urgent — fast track" className="neu-input w-full" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Applies to priority</label>
                <NeuSelect
                  value={form.priorityId}
                  onChange={(v) => set({ priorityId: v })}
                  options={[{ value: '', label: 'All priorities' }, ...((priorities as any[]) ?? []).map((p) => ({ value: p.id, label: p.label }))]}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Applies to department</label>
                <NeuSelect
                  value={form.departmentId}
                  onChange={(v) => set({ departmentId: v })}
                  options={[{ value: '', label: 'All departments' }, ...(departments ?? []).map((d) => ({ value: d.id, label: d.name }))]}
                  style={{ width: '100%' }}
                />
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {([
                ['Response — start work within', 'responseValue', 'responseUnit'],
                ['Resolution — finish within', 'resolutionValue', 'resolutionUnit'],
              ] as const).map(([label, vKey, uKey]) => (
                <div key={vKey}>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{label}</label>
                  <div className="flex gap-2">
                    <input type="number" min={0.25} step={0.25} value={form[vKey]} onChange={(e) => set({ [vKey]: e.target.value } as Partial<FormState>)} className="neu-input w-28" />
                    <NeuSelect value={form[uKey]} onChange={(v) => set({ [uKey]: v } as Partial<FormState>)} options={unitOptions} style={{ minWidth: '9rem' }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-[color:var(--line)] p-3 space-y-2">
              <p className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>Escalation</p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>Warn the assignee at</span>
                <input type="number" min={1} max={200} value={form.warnAt} onChange={(e) => set({ warnAt: e.target.value })} className="neu-input w-20" />
                <span>% of the resolution time.</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.warnManager} onChange={(e) => set({ warnManager: e.target.checked })} className="accent-brand-500" />
                  Tell the assignee's manager at
                </label>
                <input type="number" min={1} max={200} value={form.managerAt} disabled={!form.warnManager} onChange={(e) => set({ managerAt: e.target.value })} className="neu-input w-20 disabled:opacity-40" />
                <span>%.</span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setForm(null)} className="btn-neu !py-1.5 !px-3 !text-xs">Cancel</button>
              <button type="submit" disabled={createPolicy.isPending || updatePolicy.isPending} className="btn-primary !py-1.5 !px-4 !text-xs disabled:opacity-50">
                {form.id ? 'Save policy' : 'Create policy'}
              </button>
            </div>
          </form>
        )}

        <div className="min-w-0">
          <div className="overflow-x-auto">
            <SortChips sort={policySort} className="sticky left-0 px-4 py-2" />
            <table className="neu-table">
              <thead>
                <tr>
                  <SortTh label="Policy" sortKey="name" sort={policySort} className="px-4" />
                  <SortTh label="Applies to" sortKey="applies" sort={policySort} className="px-4" />
                  <SortTh label="Response" sortKey="response" sort={policySort} className="px-4" />
                  <SortTh label="Resolution" sortKey="resolution" sort={policySort} className="px-4" />
                  <SortTh label="Met target" sortKey="met" sort={policySort} className="px-4" />
                  <SortTh label="Status" sortKey="active" sort={policySort} className="px-4" />
                  <th className="px-4" />
                </tr>
              </thead>
              <tbody>
                {sortedPolicies.map((p: any) => {
                  const st = stats.get(p.id);
                  return (
                    <tr key={p.id} className="border-b border-[color:var(--line)] last:border-0" style={{ opacity: p.is_active ? 1 : 0.55 }}>
                      <td className="px-4 font-medium text-[color:var(--ink)]">{p.name}</td>
                      <td className="px-4 text-[color:var(--ink-3)]">{priorityName(p.priority_id)} · {deptName(p.department_id)}</td>
                      <td className="px-4 tabular-nums">{fmtDuration(p.response_time_minutes)}</td>
                      <td className="px-4 tabular-nums">{fmtDuration(p.resolution_time_minutes)}</td>
                      <td className="px-4 tabular-nums">{st?.met_rate != null ? `${st.met_rate}%` : '—'}{st && st.open > 0 ? <span className="ml-1 text-[11px] text-[color:var(--ink-3)]">({st.open} open)</span> : null}</td>
                      <td className="px-4">
                        <button
                          onClick={() => updatePolicy.mutate({ id: p.id, data: { is_active: !p.is_active } })}
                          className="text-xs text-brand-700 dark:text-brand-300 hover:underline"
                        >
                          {p.is_active ? 'Active' : 'Paused'}
                        </button>
                      </td>
                      <td className="px-4 text-right whitespace-nowrap">
                        <button onClick={() => startEdit(p)} className="mr-3 text-xs text-brand-700 dark:text-brand-300 hover:underline">Edit</button>
                        <button
                          onClick={async () => {
                            if (await appConfirm({ title: 'Delete this policy?', message: `“${p.name}” will be removed. Tasks that used it are matched to another policy automatically.`, confirmLabel: 'Delete', variant: 'danger' })) deletePolicy.mutate(p.id);
                          }}
                          className="text-xs text-red-600 dark:text-red-400 hover:underline"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!policies && (
                  <tr>
                    <td colSpan={7}><ContentLoader compact /></td>
                  </tr>
                )}
                {policies?.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 text-center text-[color:var(--ink-3)]">No SLA policies yet — create one to start measuring.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
