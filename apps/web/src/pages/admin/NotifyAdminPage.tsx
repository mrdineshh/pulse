import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BellRing, Send } from 'lucide-react';
import { apiClient } from '../../lib/api-client/client';
import { toast } from '../../lib/toast/toast-store';
import { appConfirm } from '../../components/ConfirmHost';
import { NeuSelect } from '../../components/NeuSelect';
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
  const [audience, setAudience] = useState<'all' | 'departments' | 'people'>('all');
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
        everyone: audience === 'all',
        department_ids: audience === 'departments' ? deptIds : undefined,
        user_ids: audience === 'people' ? userIds : undefined,
        email,
      }),
    onSuccess: (r) => {
      toast.success(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}`);
      setTitle(''); setMessage(''); setLink('');
    },
  });

  const who = audience === 'all' ? 'everyone' : audience === 'departments' ? `${deptIds.length} department${deptIds.length === 1 ? '' : 's'}` : `${userIds.length} ${userIds.length === 1 ? 'person' : 'people'}`;
  const ready = title.trim().length >= 2 && message.trim().length >= 2 && (audience === 'all' || (audience === 'departments' ? deptIds.length > 0 : userIds.length > 0));
  const nameOf = (id: string) => ((people as any[]) ?? []).find((p) => p.id === id)?.full_name ?? 'Person';

  async function submit() {
    if (!(await appConfirm({ title: `Send this to ${who}?`, message: email ? 'It goes to their notification bell and by email.' : 'It goes to their notification bell.', confirmLabel: 'Send', variant: 'default' }))) return;
    send.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="icon-box"><BellRing className="w-5 h-5" /></span>
        <div>
          <h2 className="text-lg">Send a notification</h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Sends an in-app and desktop alert.</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {TEMPLATES.map((t) => (
          <button key={t.label} type="button" onClick={() => { setTitle(t.title); setMessage(t.message); setLink(t.link); }} className="pill !py-1 !px-3 !text-xs">Use template: {t.label}</button>
        ))}
      </div>

      <div className="neu-card !p-5 grid gap-4 xl:grid-cols-2 xl:items-start">
        <div className="min-w-0">
          <label className="section-label">Who gets it</label>
          <div className="pill-tabs">
            {([['all', 'Everyone'], ['departments', 'Departments'], ['people', 'Chosen people']] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setAudience(k)} className={`pill !py-1.5 !px-4 !text-xs ${audience === k ? 'active' : ''}`}>{l}</button>
            ))}
          </div>
          {audience === 'departments' && (
            <div className="mt-2 space-y-2">
              <NeuSelect value="" onChange={(v) => v && setDeptIds((p) => (p.includes(v) ? p : [...p, v]))} options={((departments as any[]) ?? []).filter((d) => !deptIds.includes(d.id)).map((d) => ({ value: d.id, label: d.name }))} placeholder="+ Add a department…" compact style={{ width: '100%', maxWidth: '20rem' }} />
              <div className="flex flex-wrap gap-1.5">{deptIds.map((id) => <span key={id} className="pill !py-0.5 !px-2.5 !text-xs active gap-1.5">{((departments as any[]) ?? []).find((d) => d.id === id)?.name} <button type="button" onClick={() => setDeptIds((p) => p.filter((x) => x !== id))} aria-label="Remove">×</button></span>)}</div>
            </div>
          )}
          {audience === 'people' && (
            <div className="mt-2 space-y-2">
              <NeuSelect value="" onChange={(v) => v && setUserIds((p) => (p.includes(v) ? p : [...p, v]))} options={((people as any[]) ?? []).filter((p) => !userIds.includes(p.id) && p.is_active !== false).map((p) => ({ value: p.id, label: p.full_name }))} placeholder="+ Add a person…" compact style={{ width: '100%', maxWidth: '20rem' }} />
              <div className="flex flex-wrap gap-1.5">{userIds.map((id) => <span key={id} className="pill !py-0.5 !px-2.5 !text-xs active gap-1.5">{nameOf(id)} <button type="button" onClick={() => setUserIds((p) => p.filter((x) => x !== id))} aria-label="Remove">×</button></span>)}</div>
            </div>
          )}
        </div>

        <div>
          <label className="section-label">Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Please log your customer calls" className="neu-input" maxLength={120} />
        </div>
        <div className="xl:col-start-2 xl:row-start-1 xl:row-span-3">
          <label className="section-label">Message</label>
          <textarea rows={8} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should people check or do?" className="neu-input resize-none !rounded-2xl" maxLength={2000} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 items-end">
          <div>
            <label className="section-label">When they click it</label>
            <NeuSelect value={link} onChange={setLink} options={LINKS} compact style={{ width: '100%' }} />
          </div>
          <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm pb-2" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} className="accent-brand-500" />
            Also send by email
          </label>
        </div>
        <div className="flex justify-end xl:col-span-2">
          <button type="button" onClick={submit} disabled={!ready || send.isPending} className="btn-primary gap-2 disabled:opacity-50">
            <Send className="w-4 h-4" /> {send.isPending ? 'Sending…' : `Send to ${who}`}
          </button>
        </div>
      </div>
    </div>
  );
}
