import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { NeuSelect } from '../../components/NeuSelect';
import { Avatar } from '../../components/ui/Avatar';
import { atMost } from '../../lib/utils/atMost';
import { useUsers } from './hooks';
import { useAddCollaborators, useCollaboration } from './collaboration';
import { FirstName } from '../../components/ui/FirstName';

/** Working days a new person gets for their own part, until another number is typed. */
const USUAL_DAYS = 2;

/**
 * Invite collaborators: people who take over one after another. Who, how many working days their part has (it starts after the part before
 * it), and what you would like them to do.
 */
export function CollaboratorInviteForm({ taskId, onDone, onCancel }: { taskId: string; onDone?: () => void; onCancel?: () => void }) {
  const { data } = useCollaboration(taskId);
  const add = useAddCollaborators(taskId);
  const { data: people } = useUsers(undefined, true);
  const [picked, setPicked] = useState<string[]>([]);
  const [days, setDays] = useState<Record<string, string>>({});
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [myPart, setMyPart] = useState('');

  const list = data?.collaborators ?? [];
  // a task shared before parts had their own days keeps working as it did
  const ownDays = data?.work_mode !== 'turns';
  const onTask = useMemo(() => new Set(list.filter((c) => c.status !== 'declined').map((c) => c.user_id)), [list]);
  const options = ((people as any[]) ?? []).filter((p) => !onTask.has(p.id) && !picked.includes(p.id) && p.is_active !== false);
  const nameOf = (id: string) => ((people as any[]) ?? []).find((p) => p.id === id)?.full_name ?? 'Someone';
  const ownerNeedsPart = !list.some((c) => c.is_owner && (c.part_description ?? '').trim().length >= 3);
  const daysOf = (id: string) => Number(days[id] ?? USUAL_DAYS);
  const daysWrong = ownDays && picked.some((id) => !Number.isInteger(daysOf(id)) || daysOf(id) < 1);

  async function submit() {
    if (picked.length === 0 || daysWrong) return;
    await add.mutateAsync({
      user_ids: picked,
      my_part: ownerNeedsPart && myPart.trim() ? myPart.trim() : undefined,
      part_note: note.trim() || undefined,
      part_days: ownDays ? Object.fromEntries(picked.map((id) => [id, daysOf(id)])) : undefined,
    });
    setPicked([]); setNote(''); setMyPart(''); setDays({});
    onDone?.();
  }

  return (
    <div className="space-y-3">
      <NeuSelect value={pick} onChange={(v) => { if (v) setPicked((p) => [...p, v]); setPick(''); }} options={[{ value: '', label: 'Choose a person…' }, ...options.map((p) => ({ value: p.id, label: p.full_name }))]} placeholder="Choose a person…" compact style={{ width: '100%' }} />
      {picked.length > 0 && (
        <ul className="space-y-1.5">
          {picked.map((id) => (
            <li key={id} className="part-pick">
              <Avatar name={nameOf(id)} userId={id} size={24} />
              <span className="min-w-0 flex-1 break-words text-sm font-semibold" style={{ color: 'var(--ink)' }}><FirstName name={nameOf(id)} /></span>
              {ownDays && (
                <label className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>
                  <input type="number" min={1} max={250} step={1} inputMode="numeric" value={days[id] ?? String(USUAL_DAYS)} onChange={(e) => setDays((d) => ({ ...d, [id]: atMost(e.target.value, 250) }))} aria-label={`Working days for ${nameOf(id)}`} className="neu-input !min-h-0 !w-16 !py-1 text-center text-sm font-bold" />
                  days
                </label>
              )}
              <button type="button" onClick={() => setPicked((p) => p.filter((x) => x !== id))} className="nav-icon-btn !h-7 !w-7" aria-label={`Remove ${nameOf(id)}`} title="Remove"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {ownerNeedsPart && (
        <div>
          <label className="section-label">Your part (what you will do)</label>
          <textarea rows={2} value={myPart} onChange={(e) => setMyPart(e.target.value)} placeholder="e.g. Gather the numbers" className="neu-input resize-none !rounded-2xl text-sm" maxLength={2000} />
        </div>
      )}
      <div>
        <label className="section-label">What would you like them to do? (optional)</label>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="They can change this when they accept" className="neu-input resize-none !rounded-2xl text-sm" maxLength={2000} />
      </div>
      <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{ownDays ? 'Each part starts after the one before it. They join when they accept.' : 'They join when they accept.'}</p>
      <div className="flex justify-end gap-2">
        {onCancel && <button type="button" onClick={onCancel} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>}
        <button type="button" onClick={submit} disabled={picked.length === 0 || daysWrong || add.isPending} className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50">{add.isPending ? 'Sending…' : `Send invitation${picked.length > 1 ? 's' : ''}`}</button>
      </div>
      {add.isError && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{(add.error as Error).message}</p>}
    </div>
  );
}
