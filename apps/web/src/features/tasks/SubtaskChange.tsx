import { dayMonthYear } from '../../lib/locale';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, Pencil } from 'lucide-react';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { NeuSelect } from '../../components/NeuSelect';
import { apiClient } from '../../lib/api-client/client';
import { usePermission } from '../../lib/permissions/usePermission';
import { toast } from '../../lib/toast/toast-store';
import { useCollaboration } from './collaboration';
import { useAssignTask, useTask, useUpdateTask } from './hooks';

const ymd = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : '');

/**
 * Changing a subtask's owner or dates: managers and Admins (and every higher role) edit them straight away; an employee
 * sends a short request that reaches the manager and the Admins in the app (and as a desktop alert).
 */
export function SubtaskChange({ subtask: s }: { subtask: any }) {
  const qc = useQueryClient();
  const canEdit = usePermission('task.delete');
  const isAdmin = usePermission('role.manage');
  const { data: parent } = useTask(s.parent_task_id);
  const { data: collab } = useCollaboration(s.parent_task_id);
  const update = useUpdateTask(s.id);
  const assign = useAssignTask(s.id);
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(ymd(s.start_date));
  const [due, setDue] = useState(ymd(s.effective_due_date ?? s.due_date));
  const [owner, setOwner] = useState<string>(s.assignee?.id ?? s.assignee_id ?? '');
  const [unitNow, setUnitNow] = useState<'days' | 'hours'>(s.estimate_unit === 'hours' ? 'hours' : 'days');
  const [hoursNow, setHoursNow] = useState<string>(s.estimate_unit === 'hours' && s.estimate_value ? String(s.estimate_value) : '');
  const [note, setNote] = useState('');
  // the form always starts from the subtask's current dates and owner, also after they were changed (by this form or by someone else)
  useEffect(() => {
    setStart(ymd(s.start_date));
    setDue(ymd(s.effective_due_date ?? s.due_date));
    setOwner(s.assignee?.id ?? s.assignee_id ?? '');
    setUnitNow(s.estimate_unit === 'hours' ? 'hours' : 'days');
    setHoursNow(s.estimate_unit === 'hours' && s.estimate_value ? String(s.estimate_value) : '');
  }, [s.id, s.start_date, s.effective_due_date, s.due_date, s.assignee?.id, s.assignee_id, s.estimate_unit, s.estimate_value]);
  const [reqStart, setReqStart] = useState('');
  const [reqDue, setReqDue] = useState('');
  const [reqOwner, setReqOwner] = useState('');
  const [reqUnit, setReqUnit] = useState<'' | 'days' | 'hours'>('');
  const [reqHours, setReqHours] = useState('');
  const [error, setError] = useState('');

  const people = new Map<string, string>();
  const p: any = parent;
  if (p?.assignee) people.set(p.assignee.id, p.assignee.full_name);
  for (const c of collab?.collaborators ?? []) if (c.status !== 'declined' && c.status !== 'left') people.set(c.user_id, c.user.full_name);
  if (s.assignee) people.set(s.assignee.id, s.assignee.full_name);

  const send = useMutation({
    mutationFn: () => apiClient.tasks.requestChange(s.id, {
      note: note.trim() || undefined,
      start_date: reqStart || undefined,
      due_date: reqDue || undefined,
      assignee_id: reqOwner && reqOwner !== (s.assignee?.id ?? s.assignee_id) ? reqOwner : undefined,
      proposed_unit: reqUnit || undefined,
      proposed_hours: reqUnit === 'hours' ? Number(reqHours) : undefined,
    }),
    onSuccess: () => {
      toast.success('Request sent to your manager and the Admins');
      setOpen(false); setNote(''); setReqStart(''); setReqDue(''); setReqOwner(''); setReqUnit(''); setReqHours('');
      qc.invalidateQueries({ queryKey: ['request-reminders'] });
      qc.invalidateQueries({ queryKey: ['change-requests'] });
      qc.invalidateQueries({ queryKey: ['tasks', s.id, 'activity'] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not send the request'),
  });

  async function save() {
    if (!start || !due) { setError('Both dates are required.'); return; }
    if (due < start) { setError('The end date cannot be before the start date.'); return; }
    if (unitNow === 'hours' && !(Number(hoursNow) >= 0.25 && Number(hoursNow) <= 24)) { setError('Say how many hours a day (for example 3).'); return; }
    setError('');
    try {
      if (start !== ymd(s.start_date) || due !== ymd(s.effective_due_date ?? s.due_date)) {
        await update.mutateAsync({ start_date: new Date(start).toISOString(), due_date: new Date(due).toISOString() });
      }
      // the dates were just moved (when they were changed), so an overdue task is no longer past its end when it changes hands
      if (owner && owner !== (s.assignee?.id ?? s.assignee_id)) await assign.mutateAsync(owner);
      const wasHours = s.estimate_unit === 'hours';
      if (unitNow !== (wasHours ? 'hours' : 'days') || (unitNow === 'hours' && Number(hoursNow) !== Number(s.estimate_value))) {
        await apiClient.tasks.changeType(s.id, unitNow, unitNow === 'hours' ? Number(hoursNow) : undefined);
        for (const key of ['tasks', 'scorecard', 'scorecards']) qc.invalidateQueries({ queryKey: [key] });
      }
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the change');
    }
  }

  return (
    <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1.5 text-xs font-bold hover:underline" style={{ color: 'var(--brand)' }}>
        {canEdit ? <Pencil className="w-3 h-3" /> : <MessageSquarePlus className="w-3 h-3" />}
        {canEdit ? 'Edit owner & dates' : 'Request a change'}
      </button>
      {open && canEdit && (
        <div className="rounded-xl p-3 space-y-3" style={{ background: 'var(--neu-bg)', border: '1px solid var(--line)' }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="section-label">Start</label><NeuDatePicker value={start} onChange={(v) => { setStart(v); if (due && due < v) setDue(v); }} min={isAdmin ? undefined : ymd(p?.start_date) || undefined} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">End</label><NeuDatePicker value={due} onChange={setDue} min={start || undefined} max={ymd(p?.effective_due_date ?? p?.due_date) || undefined} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">Assigned to</label><NeuSelect value={owner} onChange={setOwner} options={[...people.entries()].map(([id, name]) => ({ value: id, label: name }))} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">Counted in</label><NeuSelect value={unitNow} onChange={(v) => setUnitNow(v as 'days' | 'hours')} options={[{ value: 'days', label: 'Days' }, { value: 'hours', label: 'Hours a day' }]} compact style={{ width: '100%' }} /></div>
            {unitNow === 'hours' && <div><label className="section-label">Hours a day</label><input type="number" min={0.25} max={8} step="any" value={hoursNow} onChange={(e) => setHoursNow(e.target.value)} className="neu-input w-full text-xs" placeholder="for example 3" /></div>}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Ask your manager to change it.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={update.isPending || assign.isPending} onClick={save} className="btn-primary !text-xs !py-1.5 disabled:opacity-50">Save</button>
          </div>
        </div>
      )}
      {open && !canEdit && (
        <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--neu-bg)', border: '1px solid var(--line)' }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="section-label">New start (optional)</label><NeuDatePicker value={reqStart} onChange={(v) => { setReqStart(v); if (reqDue && reqDue < v) setReqDue(v); }} min={ymd(p?.start_date) || undefined} max={ymd(p?.effective_due_date ?? p?.due_date) || undefined} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">New end (optional)</label><NeuDatePicker value={reqDue} onChange={setReqDue} min={reqStart || ymd(s.start_date) || undefined} max={ymd(p?.effective_due_date ?? p?.due_date) || undefined} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">How it is measured (optional)</label><NeuSelect value={reqUnit} onChange={(v) => setReqUnit(v as '' | 'days' | 'hours')} options={[{ value: '', label: 'Keep it as it is' }, { value: 'days', label: 'In days' }, { value: 'hours', label: 'In hours per day' }]} compact style={{ width: '100%' }} /></div>
            {reqUnit === 'hours' && <div><label className="section-label">Hours per day</label><input type="number" min={0.25} max={8} step="any" value={reqHours} onChange={(e) => setReqHours(e.target.value)} className="neu-input w-full text-xs" placeholder="for example 5" /></div>}
            {s.parent_task_id && <div><label className="section-label">Give it to (optional)</label><NeuSelect value={reqOwner} onChange={setReqOwner} options={[...people.entries()].map(([id, name]) => ({ value: id, label: name }))} compact style={{ width: '100%' }} /></div>}
          </div>
          {s.parent_task_id && (p?.effective_due_date ?? p?.due_date) && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>The end date cannot be later than the main task's end date ({dayMonthYear(new Date(ymd(p.effective_due_date ?? p.due_date)), true)}).</p>}
          {s.parent_task_id && <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Your manager decides.</p>}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} className="neu-input w-full text-xs" placeholder="Why do you need the change? (optional when you picked a date or an owner)" />
          <div className="flex justify-end gap-2">
            <button type="button" className="text-xs font-semibold" style={{ color: 'var(--text-faint)' }} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={send.isPending || (!note.trim() && !reqStart && !reqDue && !reqOwner && !reqUnit) || (reqUnit === 'hours' && !(Number(reqHours) >= 0.25 && Number(reqHours) <= 24))} onClick={() => send.mutate()} className="btn-primary !text-xs !py-1.5 disabled:opacity-50">Send request</button>
          </div>
          <p className="text-[10px] text-right" style={{ color: 'var(--text-faint)' }}>Goes to your manager and the Admins in the app. No email.</p>
        </div>
      )}
      {error && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{error}</p>}
    </div>
  );
}
