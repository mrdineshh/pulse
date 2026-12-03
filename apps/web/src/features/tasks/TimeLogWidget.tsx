import { atMost } from '../../lib/utils/atMost';
import { ENTRY_MAX_MINUTES } from '@taskapp/shared-types';
import { RemindFromMine } from '../../components/ui/RemindFromMine';
import { useState } from 'react';
import { usePermission } from '../../lib/permissions/usePermission';
import { appConfirm } from '../../components/ConfirmHost';
import { CheckCircle, Clock, Plus, Send, X, XCircle } from 'lucide-react';
import { toast } from '../../lib/toast/toast-store';
import {
  useAddTimeLog,
  useDecideTimeRequest,
  useRequestTime,
  useTimeLogs,
  useTimeRequests,
  useUpdateTimeLog,
  useDeleteTimeLog,
} from './hooks';
import { fmtDate, todayLocalISO } from '../../lib/utils/dates';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { Portal } from '../../components/ui/Portal';
import { FirstName } from '../../components/ui/FirstName';
import { NeuSelect } from '../../components/NeuSelect';
import { useShortName } from '../../lib/names';
import { useSessionStore } from '../../lib/auth/session-store';

function fmtMinutes(minutes: number) {
  if (minutes <= 0) return '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

const VISIBLE_ENTRIES = 4;

/**
 * Time tracking for one task, sized to the role.
 *  - Managers / Heads / Admins and whoever assigned the task see the log: total, pending requests to
 *    decide, recent entries, and (managers only) a one-line form to add or correct time.
 *  - Employees get no log at all — just a small "Add time" button: the time is saved at once.
 */
export function TimeLogWidget({
  taskId,
  canLogDirectly,
  isAssignee,
  canReview,
  people,
}: {
  taskId: string;
  /** Manager, Head of Department or Admin: may add/edit entries directly. */
  canLogDirectly: boolean;
  isAssignee: boolean;
  /** May approve or decline time requests on this task. */
  canReview: boolean;
  /** Group project: the people on it. Time added by hand is one person's, so it is chosen. */
  people?: { user_id: string; full_name: string }[];
}) {
  const seesLog = canLogDirectly || canReview;
  const { data: logs } = useTimeLogs(taskId, { enabled: seesLog });
  const { data: requests } = useTimeRequests(taskId);
  const addTimeLog = useAddTimeLog(taskId);
  const updateTimeLog = useUpdateTimeLog(taskId);
  const deleteTimeLog = useDeleteTimeLog(taskId);
  const isAdmin = usePermission('role.manage');
  const requestTime = useRequestTime(taskId);
  const decide = useDecideTimeRequest();

  const [hours, setHours] = useState('1');
  const [date, setDate] = useState(todayLocalISO());
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editHours, setEditHours] = useState('');
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const shortName = useShortName();
  const me = useSessionStore((s) => s.currentUser?.id);
  const team = people && people.length > 1 ? people : null;
  // someone on the project is offered themselves to begin with; anyone else must choose
  const [picked, setPicked] = useState('');
  const whose = picked || (team?.some((p) => p.user_id === me) ? me! : '');
  const nameOf = (id: string | undefined) => team?.find((p) => p.user_id === id)?.full_name;

  // the clock's own entries ("Auto-logged: ...") are not listed: only time that somebody added with the button is shown here
  const manualLogs = (logs ?? []).filter((l) => !/^auto-logged/i.test(l.note ?? ''));
  const totalMinutes = manualLogs.reduce((sum, l) => sum + l.minutes, 0);
  const pending = (requests ?? []).filter((r) => r.status === 'pending');

  function parseHours(value: string): number | null {
    const h = Number(value);
    if (!h || h <= 0 || h > 24) {
      toast.error('Enter between 0.25 and 24 hours.');
      return null;
    }
    return Math.round(h * 60);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const minutes = parseHours(hours);
    if (minutes === null) return;
    if (canLogDirectly) {
      if (team && !whose) {
        toast.error('Choose whose time this is.');
        return;
      }
      await addTimeLog.mutateAsync({ minutes, note: note || undefined, loggedAt: date, userId: team ? whose : undefined });
    } else {
      if (note.trim().length < 3) {
        toast.error('Tell your reviewer what the time was spent on.');
        return;
      }
      await requestTime.mutateAsync({ minutes, note: note.trim(), loggedAt: date });
    }
    setNote('');
    setHours('1');
    setAdding(false);
  }

  async function handleSaveEdit(logId: string) {
    const minutes = parseHours(editHours);
    if (minutes === null) return;
    await updateTimeLog.mutateAsync({ logId, data: { minutes } });
    setEditingId(null);
  }

  const busy = addTimeLog.isPending || requestTime.isPending;

  const form = (
    <form onSubmit={handleSubmit} className="flex flex-wrap gap-2 items-center">
      {team && canLogDirectly && (
        <div className="w-44">
          <NeuSelect value={whose} onChange={setPicked} options={[{ value: '', label: 'Whose time?' }, ...team.map((p) => ({ value: p.user_id, label: shortName(p.full_name) }))]} placeholder="Whose time?" compact style={{ width: '100%' }} />
        </div>
      )}
      <input
        type="number"
        min={0.25}
        max={ENTRY_MAX_MINUTES / 60}
        step={0.25}
        value={hours}
        onChange={(e) => setHours(atMost(e.target.value, ENTRY_MAX_MINUTES / 60))}
        className="w-20 rounded-xl border border-[color:var(--line)] bg-[var(--surface)] px-2 py-1.5 text-sm"
        aria-label="Hours"
      />
      <span className="text-xs text-[color:var(--ink-3)] font-medium">hrs</span>
      <NeuDatePicker value={date} onChange={setDate} max={todayLocalISO()} placeholder="Select date" compact style={{ width: '135px' }} />
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={canLogDirectly ? 'What was worked on? (optional)' : 'What did you work on?'}
        className="flex-1 rounded-xl border border-[color:var(--line)] bg-[var(--surface)] px-2 py-1.5 text-sm min-w-32"
      />
      <button type="submit" disabled={busy} className="btn-primary !py-1.5 !px-3 !text-xs gap-1 disabled:opacity-50">
        {!canLogDirectly && <Send className="w-3 h-3" />}
        {busy ? 'Saving…' : 'Add time'}
      </button>
      <button type="button" onClick={() => setAdding(false)} className="text-xs text-[color:var(--ink-3)] hover:underline">Cancel</button>
    </form>
  );

  // Employees get no log here — they ask for time through the "Add time" button next to Request Archive / Delete.
  if (!seesLog) return null;

  // ── Reviewers ───────────────────────────────────────────────────────────────
  const entries = manualLogs;
  const shown = showAll ? entries : entries.slice(0, VISIBLE_ENTRIES);

  return (
    <div className="neu-card !py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-purple-600" />
          <h2 className="text-sm font-semibold text-[color:var(--ink)]">Time added by hand</h2>
          {totalMinutes > 0 && <span className="text-sm font-bold tabular-nums text-[color:var(--ink)]">{fmtMinutes(totalMinutes)}</span>}
        </div>
        {canLogDirectly && !adding && (
          <button type="button" onClick={() => setAdding(true)} className="btn-neu !py-1 !px-3 !text-xs gap-1">
            <Plus className="w-3 h-3" /> Add time
          </button>
        )}
      </div>

      {adding && canLogDirectly && <div className="mb-3">{form}</div>}

      {pending.length > 0 && (
        <div className="mb-3 space-y-2">
          {pending.map((r) => (
            <div key={r.id} className="rounded-lg border-2 border-amber-400 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-bold tabular-nums">{fmtMinutes(r.minutes)}</span>
                  <span className="ml-1.5 text-xs text-[color:var(--ink-3)]">requested by <FirstName name={r.requester.full_name} /> · {fmtDate(r.logged_at)}</span>
                  <p className="mt-0.5 text-xs text-[color:var(--ink-2)] break-words">{r.note}</p>
                  <div className="mt-1.5"><RemindFromMine kind="time" id={r.id} compact /></div>
                </div>
                {canReview && declineId !== r.id && (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ requestId: r.id, decision: 'approved' })}
                      className="inline-flex items-center gap-1 rounded-xl border-2 border-emerald-600 bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[color:var(--ink)] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                    >
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => { setDeclineId(r.id); setDeclineNote(''); }}
                      className="inline-flex items-center gap-1 rounded-xl border-2 border-red-600 bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[color:var(--ink)] hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <XCircle className="w-3.5 h-3.5 text-red-600" /> Decline
                    </button>
                  </div>
                )}
              </div>
              {canReview && declineId === r.id && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    autoFocus
                    value={declineNote}
                    onChange={(e) => setDeclineNote(e.target.value)}
                    placeholder="Why is this declined?"
                    className="flex-1 min-w-40 rounded-xl border border-[color:var(--line)] bg-[var(--surface)] px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!declineNote.trim() || decide.isPending}
                    onClick={async () => {
                      await decide.mutateAsync({ requestId: r.id, decision: 'rejected', reviewerNote: declineNote });
                      setDeclineId(null);
                    }}
                    className="rounded-xl border-2 border-red-600 px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                  >
                    Decline
                  </button>
                  <button type="button" onClick={() => setDeclineId(null)} className="text-xs text-[color:var(--ink-3)] hover:underline">Cancel</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {entries.length === 0 ? (
        <p className="text-xs text-[color:var(--ink-3)]">Nothing added by hand.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {shown.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-1.5 text-sm text-[color:var(--ink)]">
              {editingId === l.id ? (
                <div className="flex flex-1 items-center gap-2">
                  <input
                    type="number"
                    min={0.25}
                    max={ENTRY_MAX_MINUTES / 60}
                    step={0.25}
                    value={editHours}
                    onChange={(e) => setEditHours(atMost(e.target.value, ENTRY_MAX_MINUTES / 60))}
                    className="w-20 rounded-xl border border-[color:var(--line)] bg-[var(--surface)] px-2 py-1 text-sm font-semibold"
                  />
                  <span className="text-xs text-[color:var(--ink-3)]">hrs</span>
                  <button onClick={() => handleSaveEdit(l.id)} className="rounded-xl border-2 border-emerald-600 px-2.5 py-0.5 text-xs font-semibold">Save</button>
                  <button onClick={() => setEditingId(null)} className="text-xs text-[color:var(--ink-3)] hover:underline">Cancel</button>
                </div>
              ) : (
                <>
                  <span className="min-w-0 break-words">
                    <span className="text-xs text-[color:var(--ink-3)] mr-2">{fmtDate(l.logged_at)}</span>
                    {team && nameOf((l as { user_id?: string }).user_id) && <strong className="mr-2 text-xs"><FirstName name={nameOf((l as { user_id?: string }).user_id)} /></strong>}
                    {l.note || 'Work session'}
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="font-bold tabular-nums">{fmtMinutes(l.minutes)}</span>
                    {canLogDirectly && (
                      <button
                        onClick={() => { setEditingId(l.id); setEditHours((l.minutes / 60).toString()); }}
                        className="text-xs font-semibold text-blue-600 hover:underline"
                      >
                        Edit
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        onClick={async () => { if (await appConfirm({ title: 'Delete this time entry?', message: 'The task total is recalculated. This is recorded in the activity log.', confirmLabel: 'Delete', variant: 'danger' })) deleteTimeLog.mutate(l.id); }}
                        className="text-xs font-semibold text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {entries.length > VISIBLE_ENTRIES && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs font-semibold text-blue-600 hover:underline">
          {showAll ? 'Show fewer' : `Show all ${entries.length} entries`}
        </button>
      )}
    </div>
  );
}

/** Small dialog behind the employee's "Add time" button. */
export function RequestTimeModal({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const requestTime = useRequestTime(taskId);
  const [hours, setHours] = useState('1');
  const [date, setDate] = useState(todayLocalISO());
  const [note, setNote] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const h = Number(hours);
    if (!h || h <= 0 || h > 24) {
      toast.error('Enter between 0.25 and 24 hours.');
      return;
    }
    if (note.trim().length < 3) {
      toast.error('Tell your reviewer what the time was spent on.');
      return;
    }
    await requestTime.mutateAsync({ minutes: Math.round(h * 60), note: note.trim(), loggedAt: date });
    onClose();
  }

  return (
    <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md neu-card shadow-xl animate-pop-in">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-[color:var(--ink)]">Request additional time</h3>
          <button type="button" onClick={onClose} className="rounded-xl p-1 text-[color:var(--ink-3)] hover:text-slate-600 dark:hover:text-slate-200" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-[color:var(--ink-3)] mb-4">
          Added at once, for a day inside the task dates.
        </p>
        <form onSubmit={submit} className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input type="number" min={0.25} max={ENTRY_MAX_MINUTES / 60} step={0.25} value={hours} onChange={(e) => setHours(atMost(e.target.value, ENTRY_MAX_MINUTES / 60))} className="w-24 neu-input" aria-label="Hours" />
            <span className="text-xs text-[color:var(--ink-3)] font-medium">hrs on</span>
            <NeuDatePicker value={date} onChange={setDate} max={todayLocalISO()} placeholder="Select date" compact style={{ width: '140px' }} />
          </div>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you work on?" className="w-full neu-input text-sm" />
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[color:var(--line)]">
            <button type="button" onClick={onClose} className="btn-neu !py-1.5 !px-3 !text-xs">Cancel</button>
            <button type="submit" disabled={requestTime.isPending} className="btn-primary !py-1.5 !px-4 !text-xs gap-1 disabled:opacity-50">
              <Send className="w-3 h-3" /> {requestTime.isPending ? 'Saving…' : 'Add time'}
            </button>
          </div>
        </form>
      </div>
    </div></Portal>
  );
}
