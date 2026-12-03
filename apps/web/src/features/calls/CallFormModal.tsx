import { atMost } from '../../lib/utils/atMost';
import { CALL_MAX_MINUTES } from '@taskapp/shared-types';
import { useMemo, useState } from 'react';
import { Phone, X } from 'lucide-react';
import type { CustomerCall } from '@taskapp/shared-types';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { NeuSelect } from '../../components/NeuSelect';
import { useSessionStore } from '../../lib/auth/session-store';
import { usePermission } from '../../lib/permissions/usePermission';
import { useDepartments, useUsers } from '../tasks/hooks';
import { useCreateCall, useRequestCallChange, useUpdateCall } from './hooks';
import { earliestPastDate } from '../tasks/backdate';
import { Portal } from '../../components/ui/Portal';

/**
 * create  – log a new call
 * fill    – the owner adding the details of a call converted from a task
 * edit    – an admin changing a call directly
 * request – the owner asking a manager to change a locked call (needs a reason)
 */
export type CallFormMode = 'create' | 'fill' | 'edit' | 'request';

const COPY: Record<CallFormMode, { title: string; hint: string; submit: string }> = {
  create: { title: 'Log a customer call', hint: 'Who you spoke to, when, for how long, and what happened.', submit: 'Save call' },
  fill: { title: 'Add the call details', hint: 'Add what happened and how long it went.', submit: 'Save details' },
  edit: { title: 'Edit call', hint: 'As an admin your changes save straight away.', submit: 'Save changes' },
  request: { title: 'Request a change', hint: 'Saved calls are locked. Say what to change and why.', submit: 'Send request' },
};

const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function CallFormModal({ mode, call, onClose }: { mode: CallFormMode; call?: CustomerCall; onClose: () => void }) {
  const currentUser = useSessionStore((s) => s.currentUser);
  const isAdmin = usePermission('role.manage');
  const { data: departments } = useDepartments();
  const create = useCreateCall();
  const update = useUpdateCall();
  const requestChange = useRequestCallChange();

  const [customer, setCustomer] = useState(call?.customer_name ?? '');
  const [date, setDate] = useState(call?.call_date ?? todayYmd());
  const [hours, setHours] = useState(call ? String(Math.floor(call.duration_minutes / 60)) : '0');
  const [mins, setMins] = useState(call ? String(call.duration_minutes % 60) : '30');
  const [description, setDescription] = useState(call?.description ?? '');
  const [reason, setReason] = useState('');
  const [departmentId, setDepartmentId] = useState(call?.department_id ?? currentUser?.primary_department_id ?? '');
  const [ownerId, setOwnerId] = useState(call?.owner_id ?? '');
  const [error, setError] = useState<string | null>(null);

  const showDepartment = mode === 'create' && (departments?.length ?? 0) > 1;
  const { data: members } = useUsers(mode === 'create' && isAdmin ? departmentId || undefined : undefined, isAdmin);
  const totalMinutes = useMemo(() => Math.max(0, (parseInt(hours, 10) || 0) * 60 + (parseInt(mins, 10) || 0)), [hours, mins]);
  const busy = create.isPending || update.isPending || requestChange.isPending;

  function setDuration(total: number) {
    setHours(String(Math.floor(total / 60)));
    setMins(String(total % 60));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (customer.trim().length < 2) return setError('Add the customer or what the call was about.');
    if (totalMinutes < 1) return setError('Add how long the call went.');
    if (totalMinutes > CALL_MAX_MINUTES) return setError('One call can be at most 8 hours.');
    if (description.trim().length < 3) return setError('Describe what happened on the call.');
    if (mode === 'request' && reason.trim().length < 3) return setError('Tell your manager why this needs to change.');
    try {
      const fields = { customer_name: customer.trim(), call_date: date, duration_minutes: totalMinutes, description: description.trim() };
      if (mode === 'create') {
        await create.mutateAsync({ ...fields, ...(showDepartment ? { department_id: departmentId } : {}), ...(isAdmin && ownerId ? { owner_id: ownerId } : {}) });
      } else if (mode === 'request') {
        await requestChange.mutateAsync({ id: call!.id, input: { ...fields, reason: reason.trim() } });
      } else {
        await update.mutateAsync({ id: call!.id, input: fields });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the call.');
    }
  }

  const copy = COPY[mode];
  return (
    <Portal><div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(6px)' }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-lg rounded-2xl p-6 animate-pop-in max-h-[92vh] overflow-y-auto" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <span className="icon-box"><Phone className="w-5 h-5" /></span>
            <div>
              <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{copy.title}</h3>
              <p className="text-xs max-w-sm" style={{ color: 'var(--text-muted)' }}>{copy.hint}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="nav-icon-btn !w-8 !h-8 shrink-0"><X className="w-4 h-4" /></button>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="section-label">Customer / subject <span className="text-red-500">*</span></label>
            <input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="e.g. Acme Corp — GE licences" className="neu-input" maxLength={200} autoFocus />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="section-label">Date of call <span className="text-red-500">*</span></label>
              <NeuDatePicker value={date} onChange={setDate} min={mode === 'create' && !isAdmin ? earliestPastDate() : undefined} max={isAdmin ? undefined : todayYmd()} placeholder="Pick the day" compact style={{ width: '100%' }} />
            </div>
            <div>
              <label className="section-label">How long <span className="text-red-500">*</span></label>
              <div className="flex items-center gap-1.5">
                <input type="number" min={0} max={CALL_MAX_MINUTES / 60} value={hours} onChange={(e) => setHours(atMost(e.target.value, CALL_MAX_MINUTES / 60))} className="neu-input !w-[4.5rem] !px-2 text-center" aria-label="Hours" />
                <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>h</span>
                <input type="number" min={0} max={59} value={mins} onChange={(e) => setMins(atMost(e.target.value, 59))} className="neu-input !w-[4.5rem] !px-2 text-center" aria-label="Minutes" />
                <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>min</span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 -mt-2">
            {[15, 30, 45, 60, 90].map((m) => (
              <button key={m} type="button" onClick={() => setDuration(m)} className={`pill !py-0.5 !px-3 !text-xs ${totalMinutes === m ? 'active' : ''}`}>
                {m < 60 ? `${m} min` : m === 60 ? '1 h' : '1.5 h'}
              </button>
            ))}
          </div>

          {(showDepartment || (mode === 'create' && isAdmin)) && (
            <div className="grid grid-cols-2 gap-3">
              {showDepartment && (
                <div>
                  <label className="section-label">Department</label>
                  <NeuSelect value={departmentId} onChange={(v) => { setDepartmentId(v); setOwnerId(''); }} options={(departments ?? []).map((d: any) => ({ value: d.id, label: d.name }))} compact style={{ width: '100%' }} />
                </div>
              )}
              {isAdmin && (
                <div>
                  <label className="section-label">Call made by</label>
                  <NeuSelect
                    value={ownerId}
                    onChange={setOwnerId}
                    options={[{ value: '', label: 'Me' }, ...((members as any[]) ?? []).map((m: any) => ({ value: m.id, label: m.full_name }))]}
                    compact
                    style={{ width: '100%' }}
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="section-label">What happened <span className="text-red-500">*</span></label>
            <textarea rows={5} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What was discussed, what was agreed, any follow-ups…" className="neu-input resize-none !rounded-2xl" maxLength={10000} />
          </div>

          {mode === 'request' && (
            <div>
              <label className="section-label">Why does it need to change? <span className="text-red-500">*</span></label>
              <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I entered 30 minutes but the call was 45" className="neu-input resize-none !rounded-2xl" maxLength={1000} />
            </div>
          )}

          {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button type="button" onClick={onClose} className="btn-neu">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary disabled:opacity-50">{busy ? 'Saving…' : copy.submit}</button>
          </div>
        </form>
      </div>
    </div></Portal>
  );
}
