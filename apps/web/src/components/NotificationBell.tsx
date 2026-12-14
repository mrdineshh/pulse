import { appConfirm } from './ConfirmHost';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Notification } from '@taskapp/shared-types';
import { Bell, Check, CheckCheck, CheckCircle2, KeyRound, Trash2, X } from 'lucide-react';
import { apiClient } from '../lib/api-client/client';
import { useSessionStore } from '../lib/auth/session-store';
import { claimAlert, showDesktopNotification } from '../lib/notifications/desktop-notifications';
import { openNotificationDetail } from './NotificationDetail';
import { notifLook } from '../lib/notifications/look';
import { headline, shortText } from '../lib/notifications/words';
import { toast } from '../lib/toast/toast-store';

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

/** How long a new notification stays in the corner. */
const NOTICE_MS = 12_000;

/**
 * Notification bell — polls every 30s, shows in-app toast for new notifications.
 * Does NOT auto-request browser notification permission (that's in NotificationPermissionBanner).
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [roleChangePending, setRoleChangePending] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    // NOTE: Do NOT auto-request desktop permission here — that's in NotificationPermissionBanner
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    if (!data) return;
    const markKey = `pulse.notifications.lastSeen.${currentUser?.id ?? 'me'}`;
    if (!initialLoadDoneRef.current) {
      data.forEach((n) => seenIdsRef.current.add(n.id));
      initialLoadDoneRef.current = true;
      // Opening Pulse shows what arrived while it was closed: a pop-up for each unread notification that came in since the last time
      // this browser had Pulse open (at most three, then one "and N more"), so nothing is only a number on the bell.
      let since = Date.now() - 12 * 3_600_000;
      try {
        const saved = Number(localStorage.getItem(markKey));
        if (saved > 0) since = saved;
      } catch { /* private window: fall back to the last 12 hours */ }
      const missed = data.filter((n) => !n.is_read && new Date(n.created_at).getTime() > since).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      missed.slice(0, 1).forEach(announce);
      if (missed.length > 1) toast.show({ id: 'notif-more', message: `${missed.length - 1} more new notification${missed.length === 2 ? '' : 's'}`, detail: 'Open the bell to read them.', icon: Bell, ms: NOTICE_MS });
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
    qc.setQueryData<Notification[]>(['notifications'], (old) => (old ?? []).filter((x) => x.id !== id));
    await apiClient.notifications.clear(id).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function clearAll() {
    if (!(await appConfirm({ title: 'Remove all notifications?', message: 'They leave your list for good.', confirmLabel: 'Remove all', variant: 'danger' }))) return;
    qc.setQueryData<Notification[]>(['notifications'], []);
    await apiClient.notifications.clearAll().catch(() => undefined);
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
    <div ref={ref} className="relative">
      {/* Bell button */}
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        className="nav-icon-btn relative"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full text-[10px] font-extrabold text-white px-1" style={{ background: 'var(--solid-coral)', boxShadow: '0 0 0 2px var(--surface)' }}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div className="notif-panel absolute right-0 z-50 mt-2 w-[27rem] max-w-[calc(100vw-2rem)] animate-pop-in">
          {/* Header */}
          <div className="notif-panel-head">
            <span className="flex items-center gap-2 text-sm font-extrabold" style={{ color: "var(--ink)" }}>
              Notifications {unreadCount > 0 && <span className="chip chip-coral !text-[10px] !py-0">{unreadCount} new</span>}
            </span>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button onClick={markAllRead} className="notif-head-btn tone-blue">
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark all read
                </button>
              )}
              {notifications.length > 0 && (
                <button onClick={clearAll} className="notif-head-btn tone-coral">
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear all
                </button>
              )}
            </div>
          </div>

          {/* List */}
          <ul className="max-h-[26rem] overflow-y-auto p-1.5">
            {notifications.map((n) => { const L = notifLook(n.type); const I = L.Icon; return (
              <li key={n.id}>
                <div className={`notif-row tone-${L.tone} ${!n.is_read ? 'is-unread' : ''}`} title="Click to read it in full">
                  <span className="notif-ico"><I className="w-4 h-4" /></span>

                  {/* Text */}
                  <button onClick={() => markOneRead(n)} className="flex-1 text-left min-w-0">
                    <p className={`text-[1.05rem] leading-snug break-words ${!n.is_read ? 'font-bold' : 'font-semibold'}`} style={{ color: "var(--ink)" }}>{headline(n)}</p>
                    <p className="mt-1 text-[0.85rem] font-semibold" style={{ color: "var(--ink-3)" }}>{timeAgo(n.created_at)}</p>
                  </button>

                  {/* Mark as read individually */}
                  {!n.is_read && (
                    <button
                      onClick={async () => { await apiClient.notifications.markRead(n.id); qc.invalidateQueries({ queryKey: ['notifications'] }); }}
                      className="round-act tone-blue !w-7 !h-7 shrink-0"
                      title="Mark as read"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                  {/* Clear: remove it from the list */}
                  <button onClick={() => clearOne(n.id)} className="round-act tone-coral !w-7 !h-7 shrink-0" title="Clear this notification" aria-label="Clear this notification">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </li>
            ); })}
            {notifications.length === 0 && (
              <li className="px-4 py-8 text-center text-sm" style={{ color: "var(--ink-3)" }}><span className="tile tile-green mx-auto mb-2"><CheckCircle2 className="w-5 h-5" /></span>You are all caught up.</li>
            )}
          </ul>
          <button
            onClick={() => { setOpen(false); navigate('/notifications'); }}
            className="notif-panel-foot"
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}
