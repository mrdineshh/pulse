import { useState } from 'react';
import { Clock, X } from 'lucide-react';
import type { TaskCollaboration } from '@taskapp/shared-types';
import { Avatar } from '../../components/ui/Avatar';
import { appConfirm } from '../../components/ConfirmHost';
import { NeuSelect } from '../../components/NeuSelect';
import { useSessionStore } from '../../lib/auth/session-store';
import { useUsers } from './hooks';
import { useAddMembers, useRemoveCollaborator } from './collaboration';
import { FirstName } from '../../components/ui/FirstName';

const day = (ymd: string | null | undefined) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

/** Chooses people from the task's team and puts them on the project at once. */
export function AddToProject({ taskId, departmentId, data, onDone }: { taskId: string; departmentId: string; data: TaskCollaboration; onDone: () => void }) {
  const { data: people } = useUsers(departmentId, true);
  const add = useAddMembers(taskId);
  const [picked, setPicked] = useState<string[]>([]);
  const on = new Set(data.collaborators.filter((c) => c.status === 'accepted' || c.status === 'invited').map((c) => c.user_id));
  const team = (people ?? []) as { id: string; full_name: string; is_active?: boolean }[];
  const options = team.filter((p) => !on.has(p.id) && !picked.includes(p.id) && p.is_active !== false);
  const nameOf = (id: string) => team.find((p) => p.id === id)?.full_name ?? 'Someone';

  return (
    <div className="space-y-3">
      <NeuSelect value="" onChange={(v) => { if (v) setPicked((p) => [...p, v]); }} options={[{ value: '', label: 'Choose a person…' }, ...options.map((p) => ({ value: p.id, label: p.full_name }))]} placeholder="Choose a person…" compact style={{ width: '100%' }} />
      {picked.length > 0 && (
        <ul className="space-y-1.5">
          {picked.map((id) => (
            <li key={id} className="part-pick">
              <Avatar name={nameOf(id)} userId={id} size={24} />
              <span className="min-w-0 flex-1 break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}><FirstName name={nameOf(id)} /></span>
              <button type="button" onClick={() => setPicked((p) => p.filter((x) => x !== id))} className="nav-icon-btn !h-7 !w-7" aria-label={`Remove ${nameOf(id)}`} title="Remove"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Added at once, no invitation. Their marks count from today.</p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>
        <button type="button" disabled={picked.length === 0 || add.isPending} onClick={async () => { await add.mutateAsync(picked); onDone(); }} className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50">{add.isPending ? 'Adding…' : 'Add to project'}</button>
      </div>
      {add.isError && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{(add.error as Error).message}</p>}
    </div>
  );
}

/** Who is on a group project, since when, and who left. */
export function ProjectMembers({ taskId, data, taskOpen, viewOnly }: { taskId: string; data: TaskCollaboration; taskOpen: boolean; viewOnly: boolean }) {
  const me = useSessionStore((s) => s.currentUser?.id);
  const remove = useRemoveCollaborator(taskId);
  const on = data.collaborators.filter((c) => c.status === 'accepted');
  const gone = data.collaborators.filter((c) => c.status === 'left');

  async function takeOff(userId: string, name: string) {
    const self = userId === me;
    const ok = await appConfirm({
      title: self ? 'Leave this project?' : `Take ${name} off this project?`,
      message: `${self ? 'You keep' : 'They keep'} the marks for the days before today.`,
      confirmLabel: self ? 'Leave' : 'Take off',
      variant: 'warning',
    });
    if (ok) remove.mutate(userId);
  }

  return (
    <>
      <ul className="mt-4 space-y-2">
        {on.map((c) => {
          const mine = c.user_id === me;
          const canRemove = taskOpen && !viewOnly && on.length > 1 && (data.can_remove_members || mine);
          return (
            <li key={c.user_id} className="member-row">
              <Avatar name={c.user.full_name} userId={c.user_id} size={34} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-bold" style={{ color: 'var(--ink)' }}><FirstName name={c.user.full_name} />{mine && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--brand)' }}>you</span>}</p>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>On it since {day(c.joined_on)}</p>
              </div>
              {c.timer_running && <span className="chip chip-teal"><Clock className="h-3 w-3" /> Clock on</span>}
              {canRemove && <button type="button" onClick={() => takeOff(c.user_id, c.user.full_name)} className="nav-icon-btn !h-7 !w-7" aria-label={mine ? 'Leave this project' : `Take ${c.user.full_name} off`} title={mine ? 'Leave' : 'Take off'}><X className="h-3.5 w-3.5" /></button>}
            </li>
          );
        })}
      </ul>
      {gone.length > 0 && (
        <ul className="mt-3 space-y-1">
          {gone.map((c) => (
            <li key={c.user_id} className="flex items-center gap-2 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>
              <Avatar name={c.user.full_name} userId={c.user_id} size={20} />
              <FirstName name={c.user.full_name} /> was on it from {day(c.joined_on)} to {day(c.left_on)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
