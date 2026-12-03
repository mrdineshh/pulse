import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import { NOTIFICATION_CATEGORIES, type Notification as AppNotification } from '@taskapp/shared-types';
import { Portal } from '../components/ui/Portal';
import { notifLook } from '../lib/notifications/look';

/**
 * Opens any notification in full: what happened, the details behind it, who it came from, when, and a button for the
 * page it points at. Every notification opens here when clicked, so nothing is cut off to a one-line summary.
 */
let current: AppNotification | null = null;
const listeners = new Set<(n: AppNotification | null) => void>();

export function openNotificationDetail(n: AppNotification | null) {
  current = n;
  listeners.forEach((fn) => fn(n));
}

/** Kinds that wait for the reader's answer. */
const ASKS = /^(approval_requested|task_action_requested|time_request|subtask_change_request|overtime_requested|call_change_requested|task_marks_requested|backdate_requested|task_submitted_for_review|request_escalated|marks_month_end)$/;

function openLabel(link: string, type: string): string {
  if (ASKS.test(type)) return 'Open and answer';
  if (link.includes('view=calls')) return 'Open call';
  if (/^\/tasks\/[^/?]+/.test(link)) return 'Open task';
  return 'Open';
}

/** The headed lists a notification carries (the morning and weekly notes), as they are shown in the e-mail too. */
function sectionsOf(raw: unknown): { heading: string; lines: string[] }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => s as { heading?: unknown; lines?: unknown })
    .filter((s) => typeof s.heading === 'string' && Array.isArray(s.lines) && s.lines.length > 0)
    .map((s) => ({ heading: s.heading as string, lines: (s.lines as unknown[]).map((l) => String(l).replace(/^\s*\u2022\s*/, '')) }));
}

export function NotificationDetailHost() {
  const [n, setN] = useState<AppNotification | null>(current);
  const navigate = useNavigate();

  useEffect(() => {
    listeners.add(setN);
    return () => { listeners.delete(setN); };
  }, []);

  useEffect(() => {
    if (!n) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') openNotificationDetail(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [n]);

  if (!n) return null;
  const p = (n.payload ?? {}) as Record<string, unknown>;
  const announcement = n.type === 'announcement';
  const title = n.title ?? String(p.title ?? 'Notification');
  const body = n.body ?? String(p.message ?? '');
  const link = n.link ?? (typeof p.link === 'string' && p.link.startsWith('/') ? p.link : null);
  const category = NOTIFICATION_CATEGORIES.find((c) => c.key === n.category)?.label ?? 'Notification';
  const facts = (n.facts ?? []).filter((f) => !(announcement && f.label === 'From' && !f.value));
  // the daily and weekly notes list what they are about, under headings
  const sections = sectionsOf(p.sections);
  const look = notifLook(n.type);
  const Icon = look.Icon;
  const removed = (n as { removed?: boolean }).removed;
  const close = () => openNotificationDetail(null);

  return (
    <Portal><div className="nview-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`nview-card tone-${look.tone} animate-pop-in`}>
        <header className="nview-head">
          <span className="bubble-ico"><Icon className="w-5 h-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="nview-kind">{category}</p>
            <p className="nview-when">{new Date(n.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
          </div>
          <button type="button" onClick={close} className="bubble-close" aria-label="Close" title="Close"><X className="w-4 h-4" /></button>
        </header>

        <div className="nview-body">
          <h2>{title}</h2>
          {body && <p className="nview-text">{body}</p>}

          {sections.map((s) => (
            <section key={s.heading} className="nview-section">
              <h3>{s.heading}</h3>
              <ul>
                {s.lines.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </section>
          ))}

          {sections.length === 0 && facts.length > 0 && (
            <dl className="nview-facts">
              {facts.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {removed && <p className="nview-gone">This task was archived, deleted or turned into a call, so there is nothing left to open.</p>}
        </div>

        <footer className="nview-foot">
          <button type="button" onClick={close} className="btn-neu !text-sm">Close</button>
          {link && !removed && (
            <button type="button" onClick={() => { close(); navigate(link); }} className="btn-primary !text-sm gap-1.5">{openLabel(link, n.type)} <ArrowRight className="w-4 h-4" /></button>
          )}
        </footer>
      </div>
    </div></Portal>
  );
}
