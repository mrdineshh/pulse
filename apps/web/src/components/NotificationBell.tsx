import { Flow } from './ui/useFlow';
import { appConfirm } from './ConfirmHost';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Notification } from '@taskapp/shared-types';
import { Bell, KeyRound, X } from 'lucide-react';
import { NoteRow } from './NoteRow';
import { FloatBar } from './ui/FloatBar';
import { collapse } from '../lib/motion/pulse';
import { apiClient } from '../lib/api-client/client';
import { useSessionStore } from '../lib/auth/session-store';
import { claimAlert, showDesktopNotification } from '../lib/notifications/desktop-notifications';
import { openNotificationDetail } from './NotificationDetail';
import { notifLook } from '../lib/notifications/look';
import { headline, shortText } from '../lib/notifications/words';
import { toast } from '../lib/toast/toast-store';

/** How long a new notification stays in the corner. */
const NOTICE_MS = 12_000;

/**
 * Notification bell — polls every 30s, shows in-app toast for new notifications.
 * Does NOT auto-request browser notification permission (that's in NotificationPermissionBanner).
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [roleChangePending, setRoleChangePending] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currentUser = useSessionStore((s) => s.currentUser);

  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiClient.notifications.list(),
    refetchInterval: 30_000,
    // Keep checking while the tab is in the background — that is exactly when a desktop alert matters.
    refetchIntervalInBackground: true,
  });

  // The person's own desktop-alert choices, so a switched-off kind never pops up.
  const { data: prefData } = useQuery({ queryKey: ['notification-preferences'], queryFn: () => apiClient.me.notificationPreferences() });
  const prefsRef = useRef<Map<string, boolean>>(new Map());
  prefsRef.current = new Map((prefData ?? []).map((p) => [`${p.type}:${p.channel}`, p.enabled]));

  const notifications = data ?? [];
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = notifications.slice(0, 40).filter((n) => picked.includes(n.id));
  const pick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  useEffect(() => { if (!open) setPicked([]); }, [open]);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!data) return;
    const markKey = `pulse.notifications.lastSeen.${currentUser?.id ?? 'me'}`;
    if (!initialLoadDoneRef.current) {
      data.forEach((n) => seenIdsRef.current.add(n.id));
      initialLoadDoneRef.current = true;
      // Opening Pulse shows what arrived while it was closed: a pop-up for each unread notification that came in since the last time
      // this browser had Pulse open (a pile of at most four, then "and N more"), so nothing is only a number on the bell.
      let since = Date.now() - 12 * 3_600_000;
      try {
        const saved = Number(localStorage.getItem(markKey));
        if (saved > 0) since = saved;
      } catch { /* private window: fall back to the last 12 hours */ }
      const missed = data.filter((n) => !n.is_read && new Date(n.created_at).getTime() > since).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      // the store holds four bubbles, so the "N more" one takes the fourth place
      const shown = missed.length > 4 ? 3 : 4;
      missed.slice(0, shown).forEach(announce);
      const rest = missed.length - shown;
      if (rest > 0) toast.show({ id: 'notif-more', message: `${rest} more new notifications`, detail: 'Open the bell to read them.', icon: Bell, ms: NOTICE_MS });
      try { localStorage.setItem(markKey, String(Date.now())); } catch { /* ignore */ }
      return;
    }
    try { localStorage.setItem(markKey, String(Date.now())); } catch { /* ignore */ }

    const newUnread = data.filter((n) => !n.is_read && !seenIdsRef.current.has(n.id));
    newUnread.forEach((n) => {
      seenIdsRef.current.add(n.id);

      const taskId = typeof n.payload?.taskId === 'string' ? n.payload.taskId : undefined;

      announce(n);
      const firstTab = claimAlert(n.id);

      // Also show desktop notification if permission already granted (user opted in earlier)
      const desktopWanted = prefsRef.current.get(`${n.type}:push`) !== false;
      // the pop-up above is enough while Pulse is on screen; the system alert is for when it is in another tab or minimised
      if (desktopWanted && firstTab && document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        void showDesktopNotification(headline(n), { body: 'Click to read it in Pulse.', taskId, tag: n.id, url: `/notifications?open=${n.id}`, onlyIfHidden: true });
      }

      if (currentUser && (n.type === 'role_assigned' || n.type === 'role_revoked')) {
        setRoleChangePending(true);
      }
      if ([
        'task_assigned',
        'task_reassigned',
        'status_changed',
        'approval_requested',
        'task_submitted_for_review',
        'review_changes_requested',
        'task_approved',
        'effort_budget_exceeded',
        'task_action_requested',
        'task_action_decided',
        'collab_invited',
        'collab_responded',
        'collab_turn',
        'part_moved',
        'part_on_hold',
        'group_added',
        'group_removed',
        'group_changed',
        'group_updated',
      ].includes(n.type)) {
        qc.invalidateQueries({ queryKey: ['tasks'] });
        qc.invalidateQueries({ queryKey: ['collaborator-invites'] });
        qc.invalidateQueries({ queryKey: ['dashboards'] });
      }
    });
  }, [data, currentUser]);

  /** A new notification, as a bubble in the corner with a button that opens it in full. */
  function announce(n: Notification) {
    const { tone, Icon } = notifLook(n.type);
    const id = `notif-${n.id}`;
    toast.show({
      id,
      tone,
      icon: Icon,
      message: headline(n),
      detail: shortText(n.body),
      ms: NOTICE_MS,
      action: {
        label: 'Read it',
        run: () => {
          toast.dismiss(id);
          openNotificationDetail(n);
          void apiClient.notifications.markRead(n.id).then(() => qc.invalidateQueries({ queryKey: ['notifications'] })).catch(() => undefined);
        },
      },
    });
  }

  // a new role is only picked up after a reload: say so until it is done
  useEffect(() => {
    if (!roleChangePending) return;
    toast.show({ id: 'role-changed', tone: 'amber', icon: KeyRound, message: 'Your permissions changed', detail: 'Refresh to use your new role.', ms: 0, fixed: true, action: { label: 'Refresh', run: () => window.location.reload() } });
    return () => toast.dismiss('role-changed');
  }, [roleChangePending]);

  async function markAllRead() {
    await apiClient.notifications.markAllRead();
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  // Clearing hides the notification from the list for good (it is not deleted on the server). The list updates at once.
  async function clearOne(id: string) {
    if (!(await appConfirm({ title: 'Remove this notification?', message: 'It leaves your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    await collapse(document.querySelector(`.drop.bell [data-note="${id}"]`));
    qc.setQueryData<Notification[]>(['notifications'], (old) => (old ?? []).filter((x) => x.id !== id));
    await apiClient.notifications.clear(id).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function clearAll(onlyRead: boolean) {
    if (!(await appConfirm({ title: onlyRead ? 'Remove the read notifications?' : 'Remove all notifications?', message: 'They leave your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    qc.setQueryData<Notification[]>(['notifications'], (old) => (onlyRead ? (old ?? []).filter((x) => !x.is_read) : []));
    await apiClient.notifications.clearAll(onlyRead).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function readChosen() {
    await Promise.all(chosen.filter((n) => !n.is_read).map((n) => apiClient.notifications.markRead(n.id).catch(() => undefined)));
    setPicked([]);
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function clearChosen() {
    if (!(await appConfirm({ title: `Remove ${chosen.length} notification${chosen.length === 1 ? '' : 's'}?`, message: 'They leave your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    const ids = new Set(chosen.map((n) => n.id));
    await Promise.all([...ids].map((id) => collapse(document.querySelector(`.drop.bell [data-note="${id}"]`))));
    qc.setQueryData<Notification[]>(['notifications'], (old) => (old ?? []).filter((x) => !ids.has(x.id)));
    await Promise.all([...ids].map((id) => apiClient.notifications.clear(id).catch(() => undefined)));
    setPicked([]);
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function markOneRead(n: Notification) {
    if (!n.is_read) {
      await apiClient.notifications.markRead(n.id);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
    setOpen(false);
    openNotificationDetail(n);
  }

  return (
    <>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        className="icon-btn"
        data-bell
      >
        <Bell className="i h-4 w-4" />
        {unreadCount > 0 && <span className="badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>

      {open && createPortal(
        <div id="layer">
          <div className="veil" onClick={() => setOpen(false)} />
          <div className="drop bell" role="dialog" aria-modal="true" aria-label="Notifications">
            <div className="row between" style={{ marginBottom: 16 }}>
              <h2>Notifications</h2>
              <button type="button" className="icon-btn" aria-label="Close" autoFocus onClick={() => setOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            {notifications.length > 0 && (
              <div className="row noteacts">
                <button type="button" className="btn small" disabled={unreadCount === 0} onClick={() => void markAllRead()}>Mark all as read</button>
                <button type="button" className="btn small" disabled={!notifications.some((n) => n.is_read)} onClick={() => void clearAll(true)}>Clear read</button>
                <button type="button" className="btn small danger" onClick={() => void clearAll(false)}>Delete all</button>
              </div>
            )}
            <Flow items={notifications.slice(0, 40)} size={8} className="notes">
              {(n) => <NoteRow key={n.id} n={n} onOpen={() => void markOneRead(n)} onDelete={() => void clearOne(n.id)} picked={picked.includes(n.id)} onPick={() => pick(n.id)} />}
            </Flow>
            {notifications.length === 0 && <div className="empty"><b>All caught up</b>Nothing new for you.</div>}
            <button type="button" className="btn small" onClick={() => { setOpen(false); navigate('/notifications'); }}>See all notifications</button>
          </div>
          {chosen.length > 0 && (
            <FloatBar names={chosen.map((n) => headline(n))} count={chosen.length} onClear={() => setPicked([])}>
              {chosen.some((n) => !n.is_read) && <button type="button" className="btn small" onClick={() => void readChosen()}>Mark as read</button>}
              <button type="button" className="btn small danger" onClick={() => void clearChosen()}>Delete</button>
            </FloatBar>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
