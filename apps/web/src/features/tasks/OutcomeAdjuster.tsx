import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { NeuSelect } from '../../components/NeuSelect';
import { useShortName } from '../../lib/names';

/**
 * Admin only: correct when a task really finished and how much time it really took, so the "days used" and the
 * hours (and so the scorecard) reflect what actually happened — e.g. work finished in 2 hours that could not be
 * marked complete until three days later. Shown inside the task's "Adjust time or finish date" pop-up.
 */
export function OutcomeAdjuster({ taskId, isDone, completedOn, totalMinutes, startDate, daysOnly = false, people, onClose }: {
  taskId: string;
  isDone: boolean;
  completedOn: string | null;
  totalMinutes: number;
  startDate: string | null;
  daysOnly?: boolean;
  /** Group project: each person has their own time, so one is corrected at a time. */
  people?: { user_id: string; full_name: string; logged_minutes?: number }[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const shortName = useShortName();
  const team = !daysOnly && people && people.length > 0 ? people : null;
  const [whose, setWhose] = useState('');
  const [date, setDate] = useState(completedOn ?? '');
  const [hours, setHours] = useState(String(Math.floor(totalMinutes / 60)));
  const [mins, setMins] = useState(String(totalMinutes % 60));
  const [note, setNote] = useState('');
  // the time shown and compared is the chosen person's on a group project, otherwise the task's
  const current = team ? team.find((p) => p.user_id === whose)?.logged_minutes ?? 0 : totalMinutes;
  const choose = (id: string) => {
    setWhose(id);
    const theirs = team?.find((p) => p.user_id === id)?.logged_minutes ?? 0;
    setHours(String(Math.floor(theirs / 60)));
    setMins(String(theirs % 60));
  };
  const total = (parseInt(hours, 10) || 0) * 60 + (parseInt(mins, 10) || 0);
  const timeChanged = !daysOnly && (!team || !!whose) && total !== current;
  const dateChanged = isDone && !!date && date !== completedOn;

  const save = useMutation({
    mutationFn: () =>
      apiClient.tasks.adjustOutcome(taskId, {
        ...(dateChanged ? { completed_on: date } : {}),
        ...(timeChanged ? { total_minutes: total, ...(team ? { user_id: whose } : {}) } : {}),
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success('Days and time updated');
      onClose();
    },
  });

  // a task counted in days that is still open has nothing to correct here
  if (daysOnly && !isDone) return <p className="text-sm" style={{ color: 'var(--ink-3)' }}>A task counted in days has no clock. Its finish date can be corrected once it is Completed.</p>;

  return (
    <div className="space-y-3 text-left">
      {isDone && (
        <div className="max-w-xs">
          <label className="section-label">Really finished on</label>
          <NeuDatePicker value={date} onChange={setDate} min={startDate ?? undefined} compact style={{ width: '100%' }} />
          <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-3)' }}>The days used count working days from the start date to this day.</p>
        </div>
      )}
      {team && (
        <div className="max-w-xs">
          <label className="section-label">Whose time</label>
          <NeuSelect value={whose} onChange={choose} options={[{ value: '', label: 'Choose a person…' }, ...team.map((p) => ({ value: p.user_id, label: shortName(p.full_name) }))]} placeholder="Choose a person…" compact style={{ width: '100%' }} />
        </div>
      )}
      {!daysOnly && (!team || whose) && (
        <div>
          <label className="section-label">{team ? 'Their total time on it' : 'Total time spent'}</label>
          <div className="flex items-center gap-1.5">
            <input type="number" min={0} value={hours} onChange={(e) => setHours(e.target.value)} className="neu-input !w-[4.5rem] !px-2 text-center" aria-label="Hours" />
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>h</span>
            <input type="number" min={0} max={59} value={mins} onChange={(e) => setMins(e.target.value)} className="neu-input !w-[4.5rem] !px-2 text-center" aria-label="Minutes" />
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>min</span>
          </div>
        </div>
      )}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why? (optional, kept in the activity log)" className="neu-input text-xs" maxLength={500} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-neu !py-1 !px-3 !text-xs">Cancel</button>
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending || (!timeChanged && !dateChanged)} className="btn-primary !py-1 !px-3 !text-xs disabled:opacity-50">{save.isPending ? 'Saving…' : 'Save'}</button>
      </div>
      {save.isError && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{(save.error as Error).message}</p>}
    </div>
  );
}
