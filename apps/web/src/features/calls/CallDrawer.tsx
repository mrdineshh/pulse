import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Clock, FileText, Hourglass, Pencil, Phone, Send, Trash2, X } from 'lucide-react';
import type { CallProposedChange, CustomerCall } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { appConfirm } from '../../components/ConfirmHost';
import { CallFormModal, type CallFormMode } from './CallFormModal';
import { useDecideCallChange, useDeleteCall, usePendingCallChanges } from './hooks';
import { usePermission } from '../../lib/permissions/usePermission';
import { CallOvertimeCard } from './CallOvertimeCard';
import { Portal } from '../../components/ui/Portal';
import { FirstName } from '../../components/ui/FirstName';

export function formatDuration(minutes: number) {
  if (minutes <= 0) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatCallDate(ymd: string, withYear = false) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

const FIELD_LABEL: Record<keyof CallProposedChange, string> = {
  customer_name: 'Customer',
  call_date: 'Date',
  duration_minutes: 'Duration',
  description: 'What happened',
};

export function describeChange(current: Partial<Record<keyof CallProposedChange, string | number | null>>, proposed: CallProposedChange) {
  return (Object.keys(proposed) as (keyof CallProposedChange)[]).map((key) => {
    const fmt = (v: unknown) =>
      key === 'duration_minutes' ? formatDuration(Number(v ?? 0)) : key === 'call_date' ? formatCallDate(String(v), true) : String(v ?? '—');
    return { key, label: FIELD_LABEL[key], from: fmt(current[key]), to: fmt(proposed[key]) };
  });
}

/** Right-hand panel with everything about one call and the actions this person may take on it. */
export function CallDrawer({ call, onClose }: { call: CustomerCall; onClose: () => void }) {
  const [form, setForm] = useState<CallFormMode | null>(null);
  // The decision on a requested change is made here, on the call itself. The server lists only the requests this person may decide.
  const canReview = usePermission('task.review');
  const { data: waitingChanges = [] } = usePendingCallChanges(canReview);
  const mayDecide = waitingChanges.find((r) => r.call_id === call.id) ?? null;
  const decideChange = useDecideCallChange();
  const del = useDeleteCall();

  async function handleDelete() {
    if (!(await appConfirm({ title: 'Delete this call?', message: 'It disappears from the call log. This cannot be undone.', confirmLabel: 'Delete', variant: 'danger' }))) return;
    await del.mutateAsync(call.id);
    onClose();
  }

  const changes = call.pending_change
    ? describeChange(
        { customer_name: call.customer_name, call_date: call.call_date, duration_minutes: call.duration_minutes, description: call.description },
        call.pending_change.proposed,
      )
    : [];

  return createPortal(
    <>
      <Portal><div className="fixed inset-0 z-40 animate-fade-in" style={{ background: 'rgba(15,23,42,0.45)' }} onClick={onClose} /></Portal>
      <Portal><aside className="call-drawer fixed right-3 top-3 bottom-3 z-50 w-[calc(100%-1.5rem)] max-w-md overflow-y-auto animate-pop-in">
        <div className="call-drawer-head">
          <div className="flex items-start justify-between gap-3">
            <span className="page-banner-ico"><Phone className="w-5 h-5" /></span>
            <button type="button" onClick={onClose} aria-label="Close" className="nav-icon-btn !w-8 !h-8"><X className="w-4 h-4" /></button>
          </div>
          <p className="mt-3 text-[11px] font-extrabold uppercase tracking-[0.12em]" style={{ color: 'var(--ink-3)' }}>Customer call</p>
          <h2 className="text-xl font-extrabold leading-snug break-words" style={{ color: 'var(--ink)' }}>{call.customer_name}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {call.details_pending && <span className="chip chip-amber"><Hourglass className="w-3 h-3" /> Details needed</span>}
            {call.pending_change && <span className="chip chip-violet">Change awaiting approval</span>}
            {call.converted_from_task_title && <span className="chip">Converted from a task</span>}
          </div>
        </div>
        <div className="p-5 pt-1">

        <dl className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl p-3.5 tone-blue" style={{ background: 'var(--tone-soft)' }}>
            <dt className="text-[10px] font-bold uppercase tracking-wider flex items-center gap-1"><CalendarDays className="w-3 h-3" /> Date</dt>
            <dd className="mt-1 text-sm font-bold">{formatCallDate(call.call_date, true)}</dd>
          </div>
          <div className="rounded-2xl p-3.5 tone-violet" style={{ background: 'var(--tone-soft)' }}>
            <dt className="text-[10px] font-bold uppercase tracking-wider flex items-center gap-1"><Clock className="w-3 h-3" /> Length</dt>
            <dd className="mt-1 text-sm font-bold">{formatDuration(call.duration_minutes)}</dd>
          </div>
          <div className="rounded-2xl p-3.5 col-span-2 flex items-center gap-3" style={{ background: 'var(--surface-2)' }}>
            <Avatar name={call.owner.full_name} size={34} />
            <div className="min-w-0">
              <p className="text-sm font-bold break-words" style={{ color: 'var(--text-primary)' }}><FirstName name={call.owner.full_name} /></p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{call.department.name}</p>
            </div>
          </div>
        </dl>

        <section className="mt-5">
          <h3 className="section-label flex items-center gap-1.5"><FileText className="w-3.5 h-3.5" /> What happened</h3>
          {call.description ? (
            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words" style={{ color: 'var(--text-primary)' }}>{call.description}</p>
          ) : (
            <p className="text-sm italic" style={{ color: 'var(--text-faint)' }}>Nothing written yet.</p>
          )}
        </section>

        {call.pending_change && (
          <section className="mt-5 rounded-2xl p-4 space-y-2" style={{ background: 'var(--surface-2)' }}>
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}><FirstName name={call.owner.full_name} /> asks to change this call</h3>
            {changes.map((c) => (
              <p key={c.key} className="text-xs" style={{ color: 'var(--text-muted)' }}>
                <strong style={{ color: 'var(--text-primary)' }}>{c.label}:</strong> <span className="line-through">{c.from}</span> → <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{c.to}</span>
              </p>
            ))}
            {call.pending_change.reason && <p className="text-xs" style={{ color: 'var(--text-primary)' }}><strong>Reason:</strong> {call.pending_change.reason}</p>}
            {mayDecide && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button type="button" disabled={decideChange.isPending} onClick={() => decideChange.mutate({ requestId: mayDecide.id, decision: 'approved' })} className="btn-primary !py-1 !px-3 !text-xs gap-1">Approve</button>
                <button type="button" disabled={decideChange.isPending} onClick={() => decideChange.mutate({ requestId: mayDecide.id, decision: 'rejected' })} className="btn-neu !py-1 !px-3 !text-xs gap-1">Decline</button>
              </div>
            )}
          </section>
        )}

        {!call.details_pending && <CallOvertimeCard callId={call.id} />}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {call.can_fill_details && <button type="button" onClick={() => setForm('fill')} className="btn-primary gap-1.5"><Pencil className="w-3.5 h-3.5" /> Add details</button>}
          {call.can_edit_directly && <button type="button" onClick={() => setForm('edit')} className="btn-neu gap-1.5"><Pencil className="w-3.5 h-3.5" /> Edit</button>}
          {call.can_request_change && <button type="button" onClick={() => setForm('request')} className="btn-neu gap-1.5"><Send className="w-3.5 h-3.5" /> Request change</button>}
          {call.can_delete && <button type="button" onClick={handleDelete} disabled={del.isPending} className="btn-danger gap-1.5"><Trash2 className="w-3.5 h-3.5" /> Delete</button>}
        </div>
        {!call.can_fill_details && !call.can_edit_directly && !call.can_request_change && call.pending_change && (
          <p className="mt-3 text-xs" style={{ color: 'var(--text-muted)' }}>A change is already waiting for review.</p>
        )}
        </div>
      </aside></Portal>
      {form && <CallFormModal mode={form} call={call} onClose={() => { setForm(null); if (form !== 'request') onClose(); }} />}
    </>,
    document.body,
  );
}
