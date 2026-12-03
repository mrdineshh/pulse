import { atMost } from '../../lib/utils/atMost';
import { earliestPastDate } from './backdate';
import { useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronDown, Clock, Plus } from 'lucide-react';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { NeuSelect } from '../../components/NeuSelect';
import { useCollaboration } from './collaboration';
import { useCreateTask } from './hooks';
import { usePermission } from '../../lib/permissions/usePermission';
import { Avatar } from '../../components/ui/Avatar';
import { FirstName } from '../../components/ui/FirstName';

const ymd = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : '');

/**
 * A subtask is a small task nested inside its main task: its own title, details, start and end date (both required)
 * and assignee (the main task's owner, or one of its collaborators), and its own status. It stays inside the main task.
 */
export function SubtaskForm({ parent }: { parent: { id: string; department_id: string; start_date?: string | null; due_date?: string | null; effective_due_date?: string | null; assignee?: { id: string; full_name: string } | null; work_mode?: string | null; team_members?: { user_id: string; full_name: string }[] } }) {
  const isAdminUser = usePermission('role.manage');
  const createTask = useCreateTask();
  const { data: collab } = useCollaboration(parent.id);
  const [title, setTitle] = useState('');
  const [more, setMore] = useState(false);
  const [description, setDescription] = useState('');
  // The dates start empty on purpose: nothing is filled in for the person. They open Details and choose both dates (they are required).
  const [start, setStart] = useState('');
  const [due, setDue] = useState('');
  const [assignee, setAssignee] = useState('');
  // inside a group project: who works on this subtask (everyone on the project until someone is taken out)
  const [out, setOut] = useState<string[]>([]);
  const [unit, setUnit] = useState<'days' | 'hours'>('days');
  const [hours, setHours] = useState('');
  const [error, setError] = useState('');
  // both dates over and the work done: save the subtask as Completed at once
  const [alreadyDone, setAlreadyDone] = useState(false);

  // When the page moves to another main task the form starts clean again (it never keeps the dates of a previous task).
  useEffect(() => {
    setStart('');
    setDue('');
    setAssignee('');
    setOut([]);
    setUnit('days');
    setHours('');
    setError('');
    setAlreadyDone(false);
  }, [parent.id]);

  // Whoever can be given a subtask: the owner of the main task and the people collaborating on it.
  const people = new Map<string, string>();
  if (parent.assignee) people.set(parent.assignee.id, parent.assignee.full_name);
  for (const c of collab?.collaborators ?? []) if (c.status !== 'declined' && c.status !== 'left') people.set(c.user_id, c.user.full_name);
  const owner = assignee || parent.assignee?.id || '';
  const project = parent.work_mode === 'group' ? parent.team_members ?? [] : [];
  const doing = project.filter((m) => !out.includes(m.user_id));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    if (!start || !due) { setMore(true); setError('Choose the start date and the end date of this subtask (both are required).'); return; }
    if (due < start) { setError('The end date cannot be before the start date.'); return; }
    if (unit === 'hours' && !(Number(hours) >= 0.25 && Number(hours) <= 24)) { setMore(true); setError('Say how many hours a day you will work on this subtask (for example 3).'); return; }
    if (project.length > 1 && doing.length === 0) { setMore(true); setError('Choose who works on this subtask.'); return; }
    setError('');
    try {
      await createTask.mutateAsync({
        title: title.trim(),
        description: description.trim() || undefined,
        department_id: parent.department_id,
        parent_task_id: parent.id,
        ...(project.length > 1 ? (doing.length > 1 ? { assignee_ids: doing.map((m) => m.user_id) } : { assignee_id: doing[0].user_id }) : { assignee_id: owner || undefined }),
        start_date: new Date(start).toISOString(),
        due_date: new Date(due).toISOString(),
        ...(unit === 'hours' ? { estimate_unit: 'hours' as const, estimate_value: Number(hours) } : {}),
        ...(alreadyDone && due < new Date().toLocaleDateString('en-CA') ? { already_completed: true } : {}),
      });
      setTitle(''); setDescription(''); setAssignee(''); setOut([]); setMore(false);
      setStart(''); setDue(''); setUnit('days'); setHours(''); setAlreadyDone(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the subtask.');
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2.5">
      <div className="flex gap-2">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New subtask title…" className="flex-1 neu-input" maxLength={300} />
        <button type="button" onClick={() => setMore((v) => !v)} className="btn-neu !px-3 !text-xs gap-1 shrink-0" aria-expanded={more}>
          Details <ChevronDown className={`w-3 h-3 transition-transform ${more ? 'rotate-180' : ''}`} />
        </button>
        <button type="submit" disabled={createTask.isPending || !title.trim()} className="btn-primary !text-xs gap-1.5 shrink-0 disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> Add subtask
        </button>
      </div>
      {more && (
        <div className="form-well space-y-3">
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs to be done in this subtask?" className="neu-input resize-none !rounded-2xl text-sm" maxLength={5000} />
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="section-label">Start *</label><NeuDatePicker value={start} onChange={setStart} min={[ymd(parent.start_date), isAdminUser ? '' : earliestPastDate()].filter(Boolean).sort().pop() || undefined} compact style={{ width: '100%' }} /></div>
            <div><label className="section-label">End *</label><NeuDatePicker value={due} onChange={setDue} min={start || undefined} max={ymd(parent.effective_due_date ?? parent.due_date) || undefined} compact style={{ width: '100%' }} /></div>
            {project.length <= 1 && (
              <div>
                <label className="section-label">Assigned to</label>
                <NeuSelect value={owner} onChange={setAssignee} options={[...people.entries()].map(([id, name]) => ({ value: id, label: name }))} compact style={{ width: '100%' }} />
              </div>
            )}
          </div>
          {project.length > 1 && (
            <div>
              <label className="section-label">Who works on it</label>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Who works on this subtask">
                {project.map((m) => {
                  const on = !out.includes(m.user_id);
                  return (
                    <button key={m.user_id} type="button" aria-pressed={on} onClick={() => setOut((x) => (on ? [...x, m.user_id] : x.filter((id) => id !== m.user_id)))} className={`pill !normal-case gap-1.5 ${on ? 'active' : ''}`}>
                      <Avatar name={m.full_name} userId={m.user_id} size={20} /> <FirstName name={m.full_name} /> {on && <Check className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>{doing.length > 1 ? 'They work on it together and share its marks.' : doing.length === 1 ? `Only ${doing[0].full_name} works on it and earns its marks.` : 'Choose at least one person.'}</p>
            </div>
          )}
          {/* the same choice cards as on the new task form */}
          <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="How is it counted">
            {([
              { key: 'days', tone: 'tone-violet', icon: <CalendarDays className="h-4 w-4" />, title: 'Full days', hint: 'No clock needed' },
              { key: 'hours', tone: 'tone-blue', icon: <Clock className="h-4 w-4" />, title: 'Hours a day', hint: 'You clock in and out' },
            ] as const).map((c) => (
              <button key={c.key} type="button" aria-pressed={unit === c.key} onClick={() => setUnit(c.key)} className={`step-card step-choice min-w-[11rem] ${c.tone} ${unit === c.key ? 'is-on' : ''}`}>
                <span className="step-ico">{unit === c.key ? <Check className="h-4 w-4" /> : c.icon}</span>
                <span className="min-w-0"><b>{c.title}</b><small>{c.hint}</small></span>
              </button>
            ))}
            {unit === 'hours' && (
              <div className="flex items-center gap-2">
                <input type="number" min={0.25} max={8} step="any" value={hours} onChange={(e) => setHours(atMost(e.target.value, 8))} className="neu-input !w-24 text-center text-sm font-bold" placeholder="e.g. 3" aria-label="Hours a day" />
                <span className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>hours a day *</span>
              </div>
            )}
          </div>
          {start && due && start < new Date().toLocaleDateString('en-CA') && (
            <p className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              {due < new Date().toLocaleDateString('en-CA')
                ? 'Past dates: no approval needed. Marks are given once Completed.'
                : 'Started earlier: those days count once it is In Progress or Completed.'}
            </p>
          )}
        </div>
      )}
      {more && start && due && due < new Date().toLocaleDateString('en-CA') && (
        <label className="flex cursor-pointer items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
          <input type="checkbox" className="h-4 w-4 rounded" checked={alreadyDone} onChange={(e) => setAlreadyDone(e.target.checked)} />
          Already completed: save it as Completed now
        </label>
      )}
      {error && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{error}</p>}
    </form>
  );
}
