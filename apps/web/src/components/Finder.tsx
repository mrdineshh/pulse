import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, Clock, ListTodo, Phone, Search } from 'lucide-react';
import { apiClient } from '../lib/api-client/client';
import { taskPath, taskState } from '../lib/utils/taskPath';
import { shortDay, stageLabel, stageOf } from '../lib/utils/stage';
import { useRoleScope } from '../lib/permissions/useRoleScope';
import { isDoing } from '../lib/utils/isDoing';
import { Portal } from './ui/Portal';
import { Avatar } from './ui/Avatar';

interface Hit { key: string; icon: typeof Search; title: string; sub: string; end?: ReactNode; go: () => void }

/** The header's search: a round button that opens wide on hover, and a pop-up that finds tasks, calls, people and reports. */
export function Finder({ showTimesheet, canViewReports }: { showTimesheet?: boolean; canViewReports?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState<{ name: string; hits: Hit[] }[] | null>(null);
  const navigate = useNavigate();
  const { currentUser, canViewAllTasks } = useRoleScope();
  const box = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const close = () => { setOpen(false); setQ(''); setGroups(null); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setOpen(true); }
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  // the page behind stays still while the pop-up is open
  useEffect(() => {
    if (!open) return;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = ''; };
  }, [open]);

  useEffect(() => {
    const words = q.trim().toLowerCase();
    const mine = ++run.current;
    if (words.length < 2) { setGroups(null); return; }
    const timer = setTimeout(async () => {
      const has = (...w: (string | undefined | null)[]) => w.join(' ').toLowerCase().includes(words);
      const to = (path: string, state?: unknown) => () => { close(); navigate(path, { state }); };
      const [tasks, calls, people, reports] = await Promise.all([
        apiClient.tasks.list({ q: words, limit: '8', include_subtasks: 'true' } as any).then((r: any) => r.items ?? r).catch(() => []),
        apiClient.calls.list().then((r: any) => r.items ?? r).catch(() => []),
        showTimesheet ? apiClient.users.list({ is_active: true }).then((r: any) => r.items ?? r).catch(() => []) : [],
        canViewReports ? apiClient.reports.list().then((r: any) => r.items ?? r).catch(() => []) : [],
      ]);
      if (mine !== run.current) return;
      setGroups([
        { name: 'Tasks', hits: (tasks as any[]).filter((t) => canViewAllTasks || isDoing(t, currentUser?.id)).slice(0, 6).map((t) => ({
          key: t.id, icon: ListTodo, title: t.title,
          sub: [t.parent_task && `subtask of ${t.parent_task.title}`, t.assignee?.full_name, t.department?.name].filter(Boolean).join(' · '),
          end: t.status && <span className={`pill s-${stageOf(t.status)}`}>{stageLabel[stageOf(t.status)]}</span>,
          go: to(taskPath(t), taskState(t)),
        })) },
        { name: 'Calls', hits: (calls as any[]).filter((c) => has(c.customer_name, c.description, c.owner?.full_name)).sort((a, b) => b.call_date.localeCompare(a.call_date)).slice(0, 5).map((c) => ({
          key: c.id, icon: Phone, title: c.customer_name,
          sub: [shortDay(c.call_date), c.owner?.full_name, `${c.duration_minutes} min`].filter(Boolean).join(' · '),
          go: to('/tasks?view=calls'),
        })) },
        { name: 'People', hits: (people as any[]).filter((p) => has(p.full_name)).slice(0, 5).map((p) => ({
          key: p.id, icon: Clock, title: p.full_name, sub: 'Open timesheet', end: <Avatar name={p.full_name} userId={p.id} size={26} />,
          go: to(`/tasks/timesheet/employees/${p.id}`),
        })) },
        { name: 'Reports', hits: (reports as any[]).filter((r) => has(r.name)).slice(0, 3).map((r) => ({ key: r.id, icon: ClipboardList, title: r.name, sub: 'Saved report', go: to(`/reports/${r.id}`) })) },
      ].filter((g) => g.hits.length));
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  const keys = (e: React.KeyboardEvent) => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('.hit') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[Math.min(all.length - 1, at + 1)]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (at > 0) all[at - 1].focus(); else box.current?.querySelector('input')?.focus(); }
    if (e.key === 'Enter' && at < 0) all[0]?.click();
  };

  return (
    <>
      <button type="button" className="search" onClick={() => setOpen(true)} aria-label="Search (Ctrl K)">
        <Search className="i w-4 h-4" /><span>Search</span><kbd>Ctrl K</kbd>
      </button>
      {open && (
        <Portal>
          <div className="veil" onClick={close} />
          <div ref={box} className="pop finder" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={keys}>
            <label className="ask"><Search className="i w-4 h-4" /><input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks, calls, people" aria-label="Search tasks, calls, people" autoComplete="off" /><kbd>Esc</kbd></label>
            <div className="hits">
              {groups === null ? <p className="hint">Type two letters or more of a task, a customer or a name.</p>
                : !groups.length ? <p className="hint">Nothing matches. Try another word.</p>
                : groups.map((g) => (
                  <section key={g.name}>
                    <h3>{g.name}</h3>
                    {g.hits.map((h) => (
                      <button type="button" key={h.key} className="hit" onClick={h.go}>
                        <span className="orb"><h.icon className="i w-4 h-4" /></span><span className="what"><b>{h.title}</b><small>{h.sub}</small></span>{h.end}
                      </button>
                    ))}
                  </section>
                ))}
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
