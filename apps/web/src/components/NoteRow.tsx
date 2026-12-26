import type { Notification } from '@taskapp/shared-types';
import { AlertTriangle, Bell, Inbox, ListChecks } from 'lucide-react';
import { headline } from '../lib/notifications/words';

export const NOTE_GROUPS = [['tasks', 'Tasks', ListChecks], ['requests', 'Requests and reviews', Inbox], ['system', 'System', AlertTriangle], ['other', 'Everything else', Bell]] as const;
export type NoteGroup = (typeof NOTE_GROUPS)[number][0];

export const groupOf = (n: { type?: string; category?: string }): NoteGroup =>
  n.type?.startsWith('system_') ? 'system' : n.category === 'reviews' || /request|review|approv/.test(n.type ?? '') ? 'requests' : n.category === 'tasks' ? 'tasks' : 'other';
export const noteIcon = (n: { type?: string; category?: string }) => NOTE_GROUPS.find(([g]) => g === groupOf(n))![2];
export const noteWhen = (iso: string | number) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One notification: the subject only, the message opens in a pop-up. */
export function NoteRow({ n, onOpen, onDelete, picked, onPick }: { n: Notification; onOpen: () => void; onDelete: () => void; picked?: boolean; onPick?: () => void }) {
  const Icon = noteIcon(n as any);
  return (
    <details data-note={n.id} className={`nrow k-${groupOf(n as any)}${n.is_read ? '' : ' unread'}${picked ? ' picked' : ''}`}>
      {/* the row itself never unfolds */}
      <summary onClick={(e) => { if ((e.target as Element).closest('input, button')) return; e.preventDefault(); onOpen(); }}>
        {onPick && <input type="checkbox" className="pickbox" checked={picked} onChange={onPick} aria-label={`Select "${headline(n)}"`} />}
        <span className="sbadge"><Icon className="w-4 h-4" /></span>
        <span className="subject">{headline(n)}</span>
        <span className="small muted when">{noteWhen(n.created_at)}</span>
        <button type="button" className="dismiss" onClick={onDelete} title="Delete" aria-label="Delete notification">×</button>
      </summary>
    </details>
  );
}
