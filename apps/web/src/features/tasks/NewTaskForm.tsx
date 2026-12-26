import { atMost } from '../../lib/utils/atMost';
import { taskPath } from '../../lib/utils/taskPath';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreateTask, useDepartments, usePriorities, useUsers } from './hooks';
import { ArrowRight, CalendarDays, Check, Clock, FileText, Plus, SunMedium, Timer, Users, X } from 'lucide-react';
import { countPlannedDays, countWorkingDays, estimateTotalMinutes, plannedDayList } from '@taskapp/shared-types';
import { RichTextEditor } from '../../components/RichTextEditor';
import { todayLocalISO } from '../../lib/utils/dates';
import { Spinner } from '../../components/Spinner';
import { NeuSelect } from '../../components/NeuSelect';
import { NeuDatePicker } from '../../components/NeuDatePicker';
import { useRoleScope } from '../../lib/permissions/useRoleScope';
import { usePermission } from '../../lib/permissions/usePermission';
import { earliestPastDate } from './backdate';
import { PickMenu } from '../../components/ui/PickMenu';
import { Avatar } from '../../components/ui/Avatar';
import { FirstName } from '../../components/ui/FirstName';
import { useShortName } from '../../lib/names';

export function NewTaskForm({ onDone }: { onDone: () => void }) {
  const { data: departments } = useDepartments();
  const shortName = useShortName();
  const {
    currentUser,
    isManagerOrAdmin,
    hasOrgWideAccess,
    ownDeptIds,
    effectiveDeptId,
  } = useRoleScope();
  // Admins may back-date tasks; everyone else starts today or later.
  const isAdminUser = usePermission('role.manage');

  const defaultDeptId = effectiveDeptId(undefined) ?? '';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [departmentId, setDepartmentId] = useState(defaultDeptId);
  const [priorityId, setPriorityId] = useState('');
  // The people on the task, the first being the owner (an employee is always the owner of what they create). With two or more, they either work
  // together (a group project: added at once, one task for all) or one after another (collaborators: invited, each with their own days).
  const [people, setPeople] = useState<string[]>(currentUser?.id ? [currentUser.id] : []);
  const { data: everyone } = useUsers(undefined, true);
  const [sharing, setSharing] = useState<'group' | 'relay'>('group');
  const isGroup = people.length >= 2 && sharing === 'group';
  const isRelay = people.length >= 2 && sharing === 'relay';
  /** Working days of each invited person's own part. */
  const [partDays, setPartDays] = useState<Record<string, string>>({});
  const daysOfPart = (id: string) => Number(partDays[id] ?? 2);
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [estimateValue, setEstimateValue] = useState('');
  const [estimateUnit, setEstimateUnit] = useState<'hours' | 'days'>('hours');
  // Half a day on one day (4 hours)
  const [halfDay, setHalfDay] = useState(false);
  const [validationError, setValidationError] = useState('');
  const { data: priorities } = usePriorities(departmentId || undefined);
  // fetchAll=true for managers/admins so they see all team members (not restricted to department).
  const { data: members } = useUsers(departmentId || undefined, isManagerOrAdmin);
  const createTask = useCreateTask();
  const navigate = useNavigate();

  // Available departments: org-wide users can pick any; scoped users only see their own depts
  const availableDepartments = useMemo(() => {
    return (departments ?? []).filter((d) =>
      hasOrgWideAccess ? true : ownDeptIds.length > 0 ? ownDeptIds.includes(d.id) : true,
    );
  }, [departments, hasOrgWideAccess, ownDeptIds]);

  useEffect(() => {
    // (an admin sees every department: their own is chosen to begin with, so people can be added straight away)
    const mine = availableDepartments.find((d) => d.id === currentUser?.primary_department_id)?.id;
    if (!departmentId && defaultDeptId) {
      setDepartmentId(defaultDeptId);
    } else if (!departmentId && (mine || availableDepartments.length === 1)) {
      setDepartmentId(mine ?? availableDepartments[0].id);
    }
    if (people.length === 0 && currentUser?.id) {
      setPeople([currentUser.id]);
    }
  }, [defaultDeptId, currentUser?.id, isManagerOrAdmin, departmentId, availableDepartments]);

  function handleDepartmentChange(id: string) {
    setDepartmentId(id);
    setPeople(currentUser?.id ? [currentUser.id] : []); // the last department's people are not in the new one: start with yourself
  }

  const todayStr = useMemo(() => todayLocalISO(), []);
  // Dates that have already started are simply recorded (up to two days back): no request, no approval. A manager is told. Older cannot be added.
  const pastRecorded = !!startDate && !!dueDate && dueDate < todayStr; // both dates already over: never overdue
  const pastRunning = !!startDate && startDate < todayStr && !!dueDate && dueDate >= todayStr; // started in the past, still running: overdue if it runs past its end date
  // both dates over and the work done: the person can save it as Completed at once (not for one task per person)
  const [alreadyDone, setAlreadyDone] = useState(false);
  // an hours-a-day task that starts on a past day: the hours worked on each past day must be typed now (today is clocked in and out)
  const [pastHours, setPastHours] = useState<Record<string, string>>({});
  const pastDays = useMemo(() => {
    if (estimateUnit !== 'hours' || !startDate || startDate >= todayStr || isRelay || isGroup) return [];
    const yesterday = new Date(`${todayStr}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const y = yesterday.toISOString().slice(0, 10);
    return plannedDayList(startDate, dueDate && dueDate < y ? dueDate : y);
  }, [estimateUnit, startDate, dueDate, todayStr, isRelay, isGroup]);
  // A task can start today or up to two days back. The picker does not offer earlier days (an admin can still pick any day).
  const backdateFloor = useMemo(() => earliestPastDate(), []);
  const durationDays = useMemo(() => {
    // Working days only; a task planned wholly on a weekend or holiday counts each of those days.
    if (!startDate || !dueDate) return 1;
    return countPlannedDays(startDate, dueDate);
  }, [startDate, dueDate]);

  function handleStartDateChange(val: string) {
    setStartDate(val);
    if (halfDay && val) {
      setDueDate(val);
    } else if (dueDate && val && dueDate < val) {
      setDueDate(val);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError('');
    if (!title.trim() || !departmentId) return;

    const parsedHours = parseFloat(estimateValue);

    // Regular employees creating their own tasks must provide Start Date, Due Date, and Estimate (and so must a task shared one after another)
    if (!isManagerOrAdmin || isRelay) {
      if (!startDate) {
        setValidationError('Please specify a Start Date.');
        return;
      }
      if (!dueDate) {
        setValidationError('Please specify a Due Date.');
        return;
      }
      if (estimateUnit === 'hours' && (!estimateValue || isNaN(parsedHours) || parsedHours <= 0)) {
        setValidationError('Please specify expected hours per day (e.g. 8).');
        return;
      }
      if (estimateUnit === 'hours' && (parsedHours < 0.25 || parsedHours > 8)) {
        setValidationError('Hours a day must be 0.25 to 8.');
        return;
      }
    }

    for (const day of pastDays) {
      const h = parseFloat(pastHours[day] ?? '');
      if (isNaN(h) || h < 0.25 || h > 8) {
        setValidationError(`Enter the hours worked on ${day} (0.25 to 8): this task started on a past day.`);
        return;
      }
    }

    // Hours/day is optional for managers (the assignee can scope it later); day-based estimates
    // are derived from the schedule.
    const finalEstVal = halfDay ? 0.5 : estimateUnit === 'hours'
      ? (!isNaN(parsedHours) && parsedHours > 0 ? parsedHours : undefined)
      : durationDays;

    let taskId = '';
    try {
      const task = await createTask.mutateAsync({
        title: title.trim(),
        description: description && description !== '<p></p>' ? description : undefined,
        department_id: departmentId,
        priority_id: priorityId || undefined,
        assignee_id: isGroup ? undefined : (isManagerOrAdmin ? people[0] : currentUser?.id) || undefined,
        collaborator_ids: isRelay ? people.slice(1) : undefined,
        part_days: isRelay ? Object.fromEntries(people.slice(1).map((id) => [id, daysOfPart(id)])) : undefined,
        assignee_ids: isGroup ? people : undefined,
        start_date: startDate ? new Date(startDate).toISOString() : undefined,
        due_date: dueDate ? new Date(dueDate).toISOString() : undefined,
        estimate_value: finalEstVal,
        estimate_unit: finalEstVal ? (halfDay ? 'days' : estimateUnit) : undefined,
        day_portion: halfDay ? 'half' : undefined,
        already_completed: pastRecorded && !isRelay && alreadyDone ? true : undefined,
        past_hours: pastDays.length ? pastDays.map((date) => ({ date, hours: parseFloat(pastHours[date]) })) : undefined,
      });
      taskId = (task as any)?.id ?? '';
    } catch {
      // The error toast comes from useCreateTask / the global mutation handler, and the inline
      // message below shows createTask.error — nothing more to do here.
      return;
    }

    onDone();
    if (taskId) navigate(taskPath({ id: taskId, title: title.trim() }), { state: { taskId } });
  }

  const deptOptions = [
    { value: '', label: 'Department…' },
    ...availableDepartments.map((d) => ({ value: d.id, label: d.name })),
  ];

  // who can be added with the + button: a group project takes people of the department; collaborators can be anyone active
  const nameOf = (id: string) => {
    if (id === currentUser?.id) return currentUser?.full_name ?? 'Me';
    return ([...((members as { id: string; full_name: string }[] | undefined) ?? []), ...((everyone as { id: string; full_name: string }[] | undefined) ?? [])]).find((m) => m.id === id)?.full_name ?? 'Member';
  };
  const addOptions = (() => {
    const pool = sharing === 'relay' ? ((everyone as { id: string; full_name: string; is_active?: boolean }[] | undefined) ?? []) : ((members as { id: string; full_name: string; is_active?: boolean }[] | undefined) ?? []);
    const list = pool.filter((m) => m.is_active !== false && !people.includes(m.id)).map((m) => ({ value: m.id, label: m.id === currentUser?.id ? `${m.full_name} (me)` : m.full_name }));
    if (isManagerOrAdmin && currentUser?.id && !people.includes(currentUser.id) && !list.some((o) => o.value === currentUser.id)) list.unshift({ value: currentUser.id, label: `${currentUser.full_name ?? 'Me'} (me)` });
    return list;
  })();

  const priorityOptions = [
    { value: '', label: 'Priority (default)' },
    ...(priorities ?? []).map((p) => ({ value: p.id, label: p.label })),
  ];

  const parsedEst = parseFloat(estimateValue) || 0;
  // Same budget math the server uses (working days x hours/day, or days x a standard working day)
  const budgetMinutes = estimateTotalMinutes({
    value: estimateUnit === 'hours' ? parsedEst : durationDays,
    unit: estimateUnit,
    startDate: startDate || undefined,
    dueDate: dueDate || undefined,
  });
  const totalHoursCalculated = ((budgetMinutes ?? 0) / 60).toFixed(1).replace(/\.0$/, '');
  const workingDays = estimateUnit === 'hours' && parsedEst > 0 && budgetMinutes ? Math.round(budgetMinutes / 60 / parsedEst) : durationDays;

  // what is still needed before it can be created, said in one line (a manager may leave the dates and the hours for later, except on a shared task)
  const needsDates = !isManagerOrAdmin || people.length >= 2;
  const missing = [
    !title.trim() && 'a title',
    !departmentId && 'a department',
    needsDates && !startDate && 'a start date',
    needsDates && !dueDate && 'an end date',
    (!isManagerOrAdmin || isRelay) && !halfDay && estimateUnit === 'hours' && !(parsedEst > 0) && 'hours a day',
    isRelay && people.slice(1).some((id) => !Number.isInteger(daysOfPart(id)) || daysOfPart(id) < 1) && 'the days of each part',
  ].filter(Boolean);

  // the three ways a task is counted, as cards like the "Next step" cards of a task
  const choices = [
    { key: 'hours', tone: 'tone-blue', icon: <Clock className="h-4 w-4" />, title: 'Hours a day', hint: isGroup ? 'Each uses their own clock' : 'You clock in and out', on: estimateUnit === 'hours' && !halfDay, off: false, why: '', pick: () => { setEstimateUnit('hours'); setHalfDay(false); } },
    { key: 'days', tone: 'tone-violet', icon: <CalendarDays className="h-4 w-4" />, title: 'Full days', hint: 'No clock needed', on: estimateUnit === 'days' && !halfDay, off: false, why: '', pick: () => { setEstimateUnit('days'); setHalfDay(false); } },
    { key: 'half', tone: 'tone-teal', icon: <SunMedium className="h-4 w-4" />, title: 'Half day', hint: '4 hours, one day', on: halfDay, off: isRelay, why: 'Collaborators are counted in days or hours a day', pick: () => { setEstimateUnit('days'); setHalfDay(true); if (startDate) setDueDate(startDate); } },
  ];

  const star = <span style={{ color: 'var(--t-coral)' }}>*</span>;

  return (
    <form onSubmit={handleSubmit} noValidate className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0 space-y-4">
        {/* what it is: the title as large as on the task page */}
        <section className="neu-card">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Name the task…"
            aria-label="Task title"
            className="new-title bg-transparent"
            style={{ background: 'transparent' }}
            maxLength={300}
            autoFocus
            required
          />
          <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
            <p className="mb-2 flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--ink-3)' }}><FileText className="h-3.5 w-3.5" /> Details (optional)</p>
            <RichTextEditor
              content={description}
              onChange={setDescription}
              placeholder="What needs to be done?"
              members={(members as { id: string; full_name: string }[] | undefined) ?? []}
            />
          </div>
        </section>

        {/* how it is counted */}
        <section className="neu-card">
          <div className="card-head">
            <h2 className="flex items-center gap-2.5"><span className="tile tile-blue !h-8 !w-8 !rounded-xl"><Timer className="h-4 w-4" /></span> How is it counted? {!isManagerOrAdmin && star}</h2>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3" role="group" aria-label="How is it counted">
            {choices.map((c) => (
              <button key={c.key} type="button" disabled={c.off} title={c.off ? c.why : undefined} aria-pressed={c.on} onClick={c.pick} className={`step-card step-choice ${c.tone} ${c.on ? 'is-on' : ''}`}>
                <span className="step-ico">{c.on ? <Check className="h-4 w-4" /> : c.icon}</span>
                <span className="min-w-0"><b>{c.title}</b><small>{c.hint}</small></span>
              </button>
            ))}
          </div>

          {estimateUnit === 'hours' && !halfDay && (
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <input
                type="number"
                min="0.25"
                max="8"
                step="any"
                inputMode="decimal"
                value={estimateValue}
                onChange={(e) => setEstimateValue(atMost(e.target.value, 8))}
                placeholder="e.g. 3"
                aria-label="Hours a day"
                className="neu-input !w-24 text-center text-sm font-bold"
              />
              <span className="text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>hours a day{parsedEst > 0 && startDate && dueDate ? ` · ${totalHoursCalculated} hours in all` : ''}</span>
            </div>
          )}
          {estimateUnit === 'days' && !halfDay && startDate && dueDate && (
            <p className="mt-3 text-xs font-semibold" style={{ color: 'var(--ink-3)' }}>{workingDays} {startDate && dueDate && countWorkingDays(startDate, dueDate) === 0 ? 'weekend or holiday' : 'working'} day{workingDays === 1 ? '' : 's'} · {workingDays * 8} hours in all</p>
          )}
          {pastDays.length > 0 && (
            <div className="new-past mt-3">
              <p><strong>Hours already worked:</strong> type the hours for each past day so those days count now. Today is clocked in and out as usual.</p>
              <div className="mt-2 flex flex-wrap gap-3">
                {pastDays.map((day) => (
                  <label key={day} className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--ink)' }}>
                    {day.slice(8)}/{day.slice(5, 7)}
                    <input type="number" step="any" min="0.25" max="8" required className="neu-input w-20" value={pastHours[day] ?? ''} onChange={(e) => setPastHours((h) => ({ ...h, [day]: e.target.value }))} aria-label={`Hours worked on ${day}`} />
                    <span style={{ color: 'var(--ink-3)' }}>hours</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {(pastRecorded || pastRunning) && (
            <div className="new-past mt-3">
              {pastRecorded ? (
                <>
                  <p><strong>Past dates:</strong> no approval needed. Marks are given once Completed.</p>
                  {!isRelay && (
                    <label className="mt-2 flex cursor-pointer items-center gap-2 font-bold" style={{ color: 'var(--ink)' }}>
                      <input type="checkbox" className="h-4 w-4 rounded" checked={alreadyDone} onChange={(e) => setAlreadyDone(e.target.checked)} />
                      Already completed: save it as Completed now
                    </label>
                  )}
                </>
              ) : (
                <p><strong>Started earlier:</strong> those days count once it is In Progress or Completed.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {/* who and when: the same side panel as on a task */}
      <aside className="min-w-0 space-y-4">
        <section className="neu-card space-y-3.5">
          <div>
            <label className="section-label">{people.length > 1 ? 'People' : isManagerOrAdmin ? 'Assigned to' : 'Owner'}</label>
            <div className="flex flex-wrap items-center gap-1.5">
              {people.map((id, i) => {
                const fixed = !isManagerOrAdmin && i === 0;
                const label = id === currentUser?.id ? `${shortName(nameOf(id))} (me)` : shortName(nameOf(id));
                return (
                  <span key={id} className="new-person">
                    <Avatar name={nameOf(id)} userId={id} size={24} />
                    <span className="min-w-0 break-words">{label}</span>
                    {!fixed && people.length > 1 && (
                      <button type="button" onClick={() => setPeople((p) => p.filter((x) => x !== id))} aria-label={`Remove ${nameOf(id)}`} title="Remove" className="rounded-full p-0.5 hover:bg-[var(--surface-2)]"><X className="h-3 w-3" /></button>
                    )}
                  </span>
                );
              })}
              <PickMenu options={addOptions} onPick={(v) => setPeople((p) => (p.includes(v) ? p : [...p, v]))} disabled={!departmentId} heading="Add a person to this task" title={departmentId ? 'Add another person' : 'Choose a department first'}>
                <span className={`inline-flex h-8 w-8 items-center justify-center rounded-full ${departmentId ? '' : 'opacity-40'}`} style={{ background: 'var(--brand)', color: 'var(--on-brand)' }}><Plus className="h-4 w-4" /></span>
              </PickMenu>
            </div>
            {!departmentId && <p className="mt-1.5 text-[11px] font-semibold" style={{ color: 'var(--t-amber)' }}>Choose a department to add people.</p>}
          </div>
          {people.length > 1 && (
            <div>
              <label className="section-label">How do they work?</label>
              <div className="grid gap-2" role="group" aria-label="How the people share the task">
                {([
                  { key: 'group', tone: 'tone-blue', icon: <Users className="h-4 w-4" />, title: 'Group project', hint: 'All together, one status' },
                  { key: 'relay', tone: 'tone-violet', icon: <ArrowRight className="h-4 w-4" />, title: 'Collaborators', hint: 'One after another' },
                ] as const).map((c) => (
                  <button key={c.key} type="button" aria-pressed={sharing === c.key} onClick={() => { setSharing(c.key); if (c.key === 'relay') setHalfDay(false); }} className={`step-card step-choice ${c.tone} ${sharing === c.key ? 'is-on' : ''}`}>
                    <span className="step-ico">{sharing === c.key ? <Check className="h-4 w-4" /> : c.icon}</span>
                    <span className="min-w-0"><b>{c.title}</b><small>{c.hint}</small></span>
                  </button>
                ))}
              </div>
              {isGroup && <p className="mt-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>Added at once. Each earns 75% of the marks.</p>}
              {isRelay && (
                <ul className="mt-2 space-y-1.5">
                  {people.slice(1).map((id, i) => (
                    <li key={id} className="part-pick">
                      <Avatar name={nameOf(id)} userId={id} size={22} />
                      <span className="min-w-0 flex-1 break-words text-xs font-semibold" style={{ color: 'var(--ink)' }}>Part {i + 2}: <FirstName name={nameOf(id)} /></span>
                      <input type="number" min={1} max={250} step={1} inputMode="numeric" value={partDays[id] ?? '2'} onChange={(e) => setPartDays((d) => ({ ...d, [id]: atMost(e.target.value, 250) }))} aria-label={`Working days for ${nameOf(id)}`} className="neu-input !min-h-0 !w-14 !py-1 text-center text-xs font-bold" />
                      <span className="pr-1 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>days</span>
                    </li>
                  ))}
                </ul>
              )}
              {isRelay && <p className="mt-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink-3)' }}>The dates above are the first part. They join when they accept.</p>}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
            <div>
              <label className="section-label">Start {needsDates && star}</label>
              <NeuDatePicker value={startDate} min={isAdminUser ? undefined : backdateFloor} onChange={handleStartDateChange} placeholder="Start date" compact style={{ width: '100%' }} />
            </div>
            <div>
              <label className="section-label">End {needsDates && star}</label>
              <NeuDatePicker value={dueDate} min={startDate || (isAdminUser ? undefined : backdateFloor)} onChange={(v) => setDueDate(halfDay && startDate ? startDate : v)} placeholder="End date" compact disabled={halfDay} style={{ width: '100%' }} />
              {halfDay && <p className="mt-1 text-[11px] text-muted">A half day lasts one day. For 4 hours a day over several days, choose Hours a day.</p>}
            </div>
            <div>
              <label className="section-label">Priority</label>
              <NeuSelect value={priorityId} onChange={setPriorityId} options={priorityOptions} placeholder="Priority (default)" compact style={{ width: '100%' }} />
            </div>
            <div>
              <label className="section-label">Department {star}</label>
              <NeuSelect value={departmentId} onChange={handleDepartmentChange} options={deptOptions} placeholder="Department…" compact style={{ width: '100%' }} />
            </div>
          </div>
        </section>

        <section className="neu-card space-y-2.5">
          {validationError && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{validationError}</p>}
          {createTask.isError && <p className="text-xs font-semibold" style={{ color: 'var(--t-coral)' }}>{(createTask.error as Error).message}</p>}
          <button
            type="submit"
            disabled={createTask.isPending || missing.length > 0}
            className="btn-primary w-full justify-center gap-2 disabled:opacity-50"
          >
            {createTask.isPending ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {createTask.isPending ? 'Saving…' : 'Create task'}
          </button>
          <button type="button" onClick={onDone} className="btn-ghost w-full justify-center">Cancel</button>
          {missing.length > 0 && <p className="text-center text-[11px] font-semibold" style={{ color: 'var(--t-amber)' }}>Needed: {missing.join(', ')}.</p>}
        </section>
      </aside>
    </form>
  );
}
