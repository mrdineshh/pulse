import { Deck } from '../../components/ui/Deck';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { appConfirm } from '../../components/ConfirmHost';
import { useDepartments, useUsers } from '../../features/tasks/hooks';

const LINKS = [
  { value: '', label: 'Just the message' },
  { value: '/tasks?view=calls', label: 'Open All Tasks → Calls' },
  { value: '/tasks', label: 'Open All Tasks' },
  { value: '/', label: 'Open My Tasks' },
  { value: '/scorecard', label: 'Open Scorecard' },
  { value: '/settings', label: 'Open Settings' },
];

const TEMPLATES = [
  {
    label: 'Calls are here',
    title: 'Log customer calls in Pulse',
    message: 'There is now a Calls tab inside All Tasks. If a task was really a customer call, you can ask to convert it to a call (open the task, or select it on All Tasks). Log new calls with the Add call button: the date, how long it went, and what happened. Calls you already own that came from tasks are waiting for you to add their details.',
    link: '/tasks?view=calls',
  },
  {
    label: 'Check your finished tasks',
    title: 'Please check your finished tasks',
    message: 'Make sure every finished task is marked complete, and that the time worked and the finish date are right. If something is wrong, ask your manager to correct it.',
    link: '/tasks',
  },
];

/** Admin: send a notification to everyone, some departments, or chosen people. */
export function NotifyAdminPage() {
  const { data: departments } = useDepartments();
  const { data: people } = useUsers(undefined, true, true);
  const [everyone, setEveryone] = useState(false);
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const [email, setEmail] = useState(true);

  const send = useMutation({
    mutationFn: () =>
      apiClient.notify.broadcast({
        title: title.trim(),
        message: message.trim(),
        link: link || undefined,
        everyone,
        department_ids: !everyone && deptIds.length ? deptIds : undefined,
        user_ids: !everyone && userIds.length ? userIds : undefined,
        email,
      }),
    onSuccess: (r) => {
      toast.success(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}`);
      setTitle(''); setMessage(''); setLink('');
    },
  });

  const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');
  const who = everyone ? 'everyone' : [count(deptIds.length, 'department', 'departments'), count(userIds.length, 'person', 'people')].filter(Boolean).join(' and ') || 'nobody yet';
  const ready = title.trim().length >= 2 && message.trim().length >= 2 && (everyone || deptIds.length > 0 || userIds.length > 0);
  const nameOf = (id: string) => ((people as any[]) ?? []).find((p) => p.id === id)?.full_name ?? 'Person';

  async function submit() {
    if (!(await appConfirm({ title: `Send this to ${who}?`, message: email ? 'It goes to their notification bell and by email.' : 'It goes to their notification bell.', confirmLabel: 'Send', variant: 'default' }))) return;
    send.mutate();
  }

  const adder = (label: string, list: { id: string; name: string }[], ids: string[], set: (ids: string[]) => void, nameFor: (id: string) => string) => (
    <div className="stack" style={{ gap: 6 }}>
      <select className="field" aria-label={label} value="" disabled={everyone} onChange={(e) => e.target.value && set([...ids, e.target.value])}>
        <option value="">{label}</option>
        {list.filter((x) => !ids.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <div className="row">{ids.map((id) => <button key={id} type="button" data-note={id} className="chip" title="Remove" onClick={() => set(ids.filter((x) => x !== id))}>{nameFor(id)} ×</button>)}</div>
    </div>
  );
  const depts = (departments as any[]) ?? [];

  return (
    <div className="stack">
      <section className="card">
        <header><h2 className="row">Send a notification</h2></header>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
          <b className="small">Start from</b>
          <Deck className="strip">
            {TEMPLATES.map((t) => (
              <button key={t.label} type="button" className="wcard minicard" onClick={() => { setTitle(t.title); setMessage(t.message); setLink(t.link); }}><b>{t.label}</b><span className="small muted">{t.title}</span></button>
            ))}
          </Deck>
          <b className="small">Who gets it</b>
          <label className="check"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /><span><b>Everyone</b></span></label>
          <div className="formgrid">
            {adder('Add a department', depts.map((d) => ({ id: d.id, name: d.name })), deptIds, setDeptIds, (id) => depts.find((d) => d.id === id)?.name ?? 'Department')}
            {adder('Add a person', ((people as any[]) ?? []).filter((x) => x.is_active !== false).map((x) => ({ id: x.id, name: x.full_name })), userIds, setUserIds, nameOf)}
          </div>
          <label className="stack" style={{ gap: 6 }}><b className="small">Title</b><input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Please log your customer calls" maxLength={120} /></label>
          <label className="stack" style={{ gap: 6 }}><b className="small">Message</b><textarea className="field" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should people check or do?" maxLength={2000} /></label>
          <label className="stack" style={{ gap: 6 }}><b className="small">When they click it</b>
            <select className="field" value={link} onChange={(e) => setLink(e.target.value)}>
              {LINKS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /><span><b>Also send by email</b></span></label>
          <div><button type="submit" className="btn primary" disabled={!ready || send.isPending}><Bell className="i w-4 h-4" />{send.isPending ? 'Sending…' : 'Send'}</button></div>
        </form>
      </section>
    </div>
  );
}
