import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Hourglass, PlayCircle, Plus, Users, X } from 'lucide-react';
import type { TaskCollaborator } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { appConfirm } from '../../components/ConfirmHost';
import { useSessionStore } from '../../lib/auth/session-store';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { CollaboratorInviteForm } from './CollaboratorInviteForm';
import { AddToProject, ProjectMembers } from './GroupProject';
import { useCollaboration, useFinishPart, useRemoveCollaborator, useRespondToInvite, useUpdateCollaboratorPart } from './collaboration';
import { FirstName } from '../../components/ui/FirstName';

const fmtWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null);
const fmtDay = (ymd: string | null) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null);

const CHIP: Record<string, { label: string; bg: string; fg: string }> = {
  active: { label: 'Working now', bg: 'color-mix(in srgb,#3d5bff 14%,transparent)', fg: '#3d5bff' },
  waiting: { label: 'Waiting for turn', bg: 'color-mix(in srgb,#64748b 14%,transparent)', fg: '#64748b' },
  done: { label: 'Finished', bg: 'color-mix(in srgb,#3d5bff 14%,transparent)', fg: '#153e80' },
  invited: { label: 'Invited', bg: 'color-mix(in srgb,#0d59d2 15%,transparent)', fg: '#0b4bb2' },
  declined: { label: 'Declined', bg: 'color-mix(in srgb,#dc2626 12%,transparent)', fg: '#dc2626' },
};
const chipFor = (c: TaskCollaborator) => CHIP[c.status === 'accepted' ? c.part : c.status];

/** One person's part: who, what they do, when they work, and what they logged. */
function PartRow({ c, taskId, isMe, canManage, taskOpen, ownDays, onRemove }: { c: TaskCollaborator; taskId: string; isMe: boolean; canManage: boolean; taskOpen: boolean; /** Each part has its own days and end date. */ ownDays: boolean; onRemove: () => void }) {
  const update = useUpdateCollaboratorPart(taskId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.part_description ?? '');
  const [from, setFrom] = useState(c.planned_start ?? '');
  const [to, setTo] = useState(c.planned_end ?? '');
  // on a task that is already finished, somebody who never got a turn is not "waiting" any more
  const chip = !taskOpen && c.part === 'waiting' && c.status === 'accepted' ? { label: 'Did not need a turn', bg: 'color-mix(in srgb,#64748b 14%,transparent)', fg: '#64748b' } : chipFor(c);
  const canEdit = (isMe || canManage) && c.status !== 'declined' && (c.part !== 'done' || canManage) && taskOpen;
  const canRemove = !c.is_owner && c.part === 'waiting' && taskOpen && (isMe || canManage || c.status === 'invited');

  // dates of a part decide its marks, so only a manager changes them
  const mayDate = !ownDays || canManage;
  async function save() {
    await update.mutateAsync({ userId: c.user_id, part_description: text, ...(mayDate ? { planned_start: from || null, planned_end: to || null } : {}) });
    setEditing(false);
  }

  return (
    <li className="rounded-2xl p-3.5" style={{ background: c.part === 'active' && c.status === 'accepted' ? 'color-mix(in srgb, var(--brand-tint) 7%, var(--neu-card))' : 'var(--neu-card)', border: `1px solid ${c.part === 'active' && c.status === 'accepted' ? 'color-mix(in srgb, var(--brand-tint) 30%, var(--surface))' : 'transparent'}` }}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold" style={{ background: 'var(--neu-bg)', color: 'var(--text-muted)' }}>{c.position}</span>
        <Avatar name={c.user.full_name} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}><FirstName name={c.user.full_name} />{isMe && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--brand)' }}>you</span>}</span>
            {c.is_owner && <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>Task owner</span>}
            <span className="badge" style={{ background: chip.bg, color: chip.fg }}>
              {c.part === 'active' && c.status === 'accepted' ? <PlayCircle className="w-3 h-3" /> : c.part === 'done' ? <CheckCircle2 className="w-3 h-3" /> : c.status === 'invited' ? <Hourglass className="w-3 h-3" /> : null}
              {chip.label}
            </span>
          </div>

          {editing ? (
            <div className="mt-2 space-y-2">
              <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="What will you do in this task?" className="neu-input resize-none !rounded-2xl text-sm" maxLength={2000} />
              {mayDate && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>Working</span>
                  <div className="w-36"><NeuDatePicker value={from} onChange={setFrom} placeholder="From" compact style={{ width: '100%' }} /></div>
                  <span className="text-xs" style={{ color: 'var(--text-faint)' }}>to</span>
                  <div className="w-36"><NeuDatePicker value={to} onChange={setTo} min={from || undefined} placeholder="Until" compact style={{ width: '100%' }} /></div>
                </div>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={save} disabled={update.isPending} className="btn-primary !py-1 !px-3 !text-xs">{update.isPending ? 'Saving…' : 'Save'}</button>
                <button type="button" onClick={() => { setEditing(false); setText(c.part_description ?? ''); setFrom(c.planned_start ?? ''); setTo(c.planned_end ?? ''); }} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-1 text-sm break-words whitespace-pre-wrap" style={{ color: c.part_description ? 'var(--text-muted)' : 'var(--text-faint)' }}>
                {c.part_description || (c.status === 'invited' ? 'Waiting for them to describe their part.' : 'No description yet.')}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                {(c.planned_start || c.planned_end) && <span className="inline-flex items-center gap-1" style={ownDays ? { color: 'var(--ink-2)', fontWeight: 700 } : undefined}><Clock className="w-3 h-3" /> {ownDays && c.part_days ? `${c.part_days} day${c.part_days === 1 ? '' : 's'}, ` : 'Planned '}{fmtDay(c.planned_start) ?? '…'} to {fmtDay(c.planned_end) ?? '…'}</span>}
                {c.started_at && <span>Started {fmtWhen(c.started_at)}</span>}
                {c.finished_at && <span>Finished {fmtWhen(c.finished_at)}</span>}
                {c.part === 'done' && c.estimate_unit && <span className="font-semibold" style={{ color: 'var(--text-muted)' }}>Measured in {c.estimate_unit === 'hours' ? `${c.estimate_value ?? ''} hours a day` : 'days'}</span>}
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {c.status === 'invited' && !isMe && !c.is_owner && taskOpen && (canManage || canEdit) && (
            <button type="button" className="btn-neu !py-1 !px-2.5 !text-xs" title="Remind them to answer the invitation" onClick={async () => { try { await apiClient.tasks.nudgeCollaborator(taskId, c.user_id); toast.success('They have been reminded'); } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not remind them'); } }}>Notify</button>
          )}
          {canEdit && !editing && <button type="button" onClick={() => { setText(c.part_description ?? ''); setFrom(c.planned_start ?? ''); setTo(c.planned_end ?? ''); setEditing(true); }} className="btn-neu !py-1 !px-2.5 !text-xs">Edit</button>}
          {canRemove && !editing && (
            <button type="button" onClick={onRemove} className="nav-icon-btn !w-7 !h-7" aria-label={isMe ? 'Leave this task' : 'Remove from this task'} title={isMe ? 'Leave' : 'Remove'}>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Who works on a task. One person to begin with; more can join in one of two ways:
 *  - a group project: everyone works on it together (added at once, one status for all);
 *  - collaborators: one after another, each with their own days; they join once they accept, and the task passes along when a part is finished.
 */
export function CollaboratorsWidget({ taskId, taskOpen, departmentId }: { taskId: string; taskOpen: boolean; departmentId: string }) {
  const viewOnly = useViewOnly();
  const currentUser = useSessionStore((s) => s.currentUser);
  const { data } = useCollaboration(taskId);
  const respond = useRespondToInvite(taskId);
  const finish = useFinishPart(taskId);
  const remove = useRemoveCollaborator(taskId);

  /** Which form is open under the buttons. */
  const [adding, setAdding] = useState<null | 'project' | 'next'>(null);
  const [acceptText, setAcceptText] = useState('');
  const [askWords, setAskWords] = useState(false);
  const [words, setWords] = useState('');

  if (!data) return null;
  const mode = data.work_mode ?? null;
  const list = data.collaborators;
  const mine = list.find((c) => c.user_id === currentUser?.id);
  const myInvite = mine && mine.status === 'invited' ? mine : null;
  const shown = list.filter((c) => c.status !== 'declined' || c.user_id === currentUser?.id);
  const nextAfterMe = list.filter((c) => c.status === 'accepted' && c.part === 'waiting').length;
  const pendingInvites = list.filter((c) => c.status === 'invited').length;
  const last = nextAfterMe === 0 && pendingInvites === 0;
  const canAddProject = !!data.can_add_members && taskOpen && !viewOnly;
  const canAddNext = data.can_invite && taskOpen && !viewOnly && mode !== 'group';

  // whoever's turn it is must say what they did: the first person was never asked, so it is asked here
  const turnRow = list.find((c) => c.part === 'active' && c.status === 'accepted');
  const needsWords = !!turnRow && !(turnRow.part_description ?? '').trim();

  async function finishMyPart(words?: string) {
    if (needsWords && (words ?? '').trim().length < 3) { setAskWords(true); return; }
    const ok = await appConfirm({
      title: last ? 'Finish your part and complete the task?' : 'Finish your part?',
      message: last ? 'You are the last one, so the task will be marked Completed.' : nextAfterMe > 0 ? `${mine?.part === 'active' ? 'Your time' : 'Their time'} on this task is saved and it passes to ${data?.next_up ?? 'the next person'}. The task goes back to In Progress for them.` : 'Your time is saved. The task waits for the invited people to accept.',
      confirmLabel: last ? 'Finish & complete' : 'Finish my part',
      variant: 'default',
    });
    if (ok) { finish.mutate(needsWords ? (words ?? '').trim() : undefined); setAskWords(false); setWords(''); }
  }

  const line = mode === 'group' ? 'Everyone works on it together. While two or more are on it, each earns 75% of the marks.'
    : mode === 'relay' ? 'One after another. Each person has their own days and end date.'
      : mode === 'turns' ? 'Each person does their part in turn; the task passes along when a part is finished.'
        : 'One person is on this task.';
  const title = mode === 'group' ? 'Group project' : mode ? 'Collaborators' : 'People on this task';

  return (
    <div className="neu-card relative">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="icon-box !w-9 !h-9"><Users className="w-4 h-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{title}</h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{line}</p>
        </div>
      </div>

      {adding === null && (canAddProject || canAddNext || (data.can_finish_part && taskOpen && !viewOnly)) && (
        <>
          {mode === null && canAddProject && canAddNext ? (
            // two ways to bring someone in, said plainly before one is chosen
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <button type="button" onClick={() => setAdding('project')} className="step-card tone-blue">
                <span className="step-ico"><Users className="h-4 w-4" /></span>
                <span className="min-w-0"><b>Work together</b><small>A group project from today</small></span>
              </button>
              <button type="button" onClick={() => setAdding('next')} className="step-card tone-violet">
                <span className="step-ico"><ArrowRight className="h-4 w-4" /></span>
                <span className="min-w-0"><b>Add a collaborator</b><small>They start after your part</small></span>
              </button>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {data.can_finish_part && taskOpen && !viewOnly && mode !== null && (
                <button type="button" onClick={() => finishMyPart()} disabled={finish.isPending || !!data.waiting_for_answer} className="btn-primary !py-1.5 gap-1.5 !text-xs disabled:opacity-50">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {finish.isPending ? 'Saving…' : last && list.length > 1 ? 'Finish my part & complete' : data.next_up ? `${mine?.part === 'active' ? 'Finish my part & hand over to' : 'Hand over to'} ${data.next_up}` : 'Finish my part'}
                </button>
              )}
              {canAddProject && (
                <button type="button" onClick={() => setAdding('project')} className="btn-neu !py-1.5 gap-1.5 !text-xs"><Plus className="w-3.5 h-3.5" /> Add person</button>
              )}
              {canAddNext && (
                <button type="button" onClick={() => setAdding('next')} className="btn-neu !py-1.5 gap-1.5 !text-xs"><Plus className="w-3.5 h-3.5" /> Add collaborator</button>
              )}
            </div>
          )}
          {askWords && needsWords && (
            <div className="mt-3 space-y-2">
              <label className="section-label">What did you do in your part? (the next person reads it)</label>
              <textarea rows={2} value={words} onChange={(e) => setWords(e.target.value)} maxLength={500} placeholder="For example: built the first version and wrote the notes" className="neu-input resize-none !rounded-xl w-full text-sm" />
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-neu !py-1 !px-3 !text-xs" onClick={() => { setAskWords(false); setWords(''); }}>Cancel</button>
                <button type="button" className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50" disabled={words.trim().length < 3 || finish.isPending} onClick={() => finishMyPart(words)}>Continue</button>
              </div>
            </div>
          )}
          {data.waiting_for_answer && data.can_finish_part && taskOpen && (
            <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--t-amber)' }}>{data.waiting_for_answer} has not accepted yet. You can hand over once they accept, or remove them.</p>
          )}
        </>
      )}

      {adding && (
        <div className="add-panel mt-4">
          <p className="mb-3 text-sm font-bold" style={{ color: 'var(--ink)' }}>{adding === 'project' ? 'Add to the group project' : 'Invite a collaborator'}</p>
          {adding === 'project'
            ? <AddToProject taskId={taskId} departmentId={departmentId} data={data} onDone={() => setAdding(null)} />
            : <CollaboratorInviteForm taskId={taskId} onDone={() => setAdding(null)} onCancel={() => setAdding(null)} />}
        </div>
      )}

      {myInvite && taskOpen && (
        <div className="mt-4 rounded-2xl p-4 space-y-2.5" style={{ background: 'color-mix(in srgb, #0d59d2 8%, var(--neu-bg))', border: '1px solid color-mix(in srgb, #0d59d2 28%, var(--surface))' }}>
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>You were invited to take a part of this task{mode === 'relay' && myInvite.part_days ? `: ${myInvite.part_days} day${myInvite.part_days === 1 ? '' : 's'}, ${fmtDay(myInvite.planned_start)} to ${fmtDay(myInvite.planned_end)}` : ''}</p>
          <textarea rows={2} value={acceptText || myInvite.part_description || ''} onChange={(e) => setAcceptText(e.target.value)} placeholder="Describe the part you will do…" className="neu-input resize-none !rounded-2xl text-sm" maxLength={2000} />
          <div className="flex gap-2">
            <button type="button" onClick={() => respond.mutate({ accept: true, part_description: (acceptText || myInvite.part_description || '').trim() })} disabled={respond.isPending} className="btn-primary !py-1.5 !px-4 !text-xs">Accept</button>
            <button type="button" onClick={() => respond.mutate({ accept: false })} disabled={respond.isPending} className="btn-neu !py-1.5 !px-4 !text-xs">Decline</button>
          </div>
        </div>
      )}

      {mode === 'group' && <ProjectMembers taskId={taskId} data={data} taskOpen={taskOpen} viewOnly={viewOnly} />}
      {mode !== 'group' && mode !== null && shown.length > 0 && (
        <ol className="mt-4 space-y-2">
          {shown.map((c) => (
            <PartRow
              key={c.user_id}
              c={c}
              taskId={taskId}
              isMe={c.user_id === currentUser?.id}
              canManage={data.can_manage}
              taskOpen={taskOpen}
              ownDays={mode === 'relay'}
              onRemove={async () => { if (await appConfirm({ title: c.user_id === currentUser?.id ? 'Leave this task?' : `Remove ${c.user.full_name}?`, message: 'Their invitation or waiting turn is withdrawn.', confirmLabel: c.user_id === currentUser?.id ? 'Leave' : 'Remove', variant: 'warning' })) remove.mutate(c.user_id); }}
            />
          ))}
        </ol>
      )}
    </div>
  );
}
