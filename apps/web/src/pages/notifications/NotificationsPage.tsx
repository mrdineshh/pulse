import { appConfirm } from '../../components/ConfirmHost';
import { MyRequestsPanel } from "../../features/tasks/MyRequestsPanel";
import { NeuSelect } from '../../components/NeuSelect';
import { useEffect } from "react";
import { usePersistedState } from "../../lib/utils/usePersisted";
import { PageHeader } from "../../components/ui/PageHeader";
import { useSearchParams } from "react-router-dom";
import { openNotificationDetail } from "../../components/NotificationDetail";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, CheckCheck, Trash2, X,
} from "lucide-react";
import type { Notification } from "@taskapp/shared-types";
import { notifLook } from "../../lib/notifications/look";
import { headline, shortText } from "../../lib/notifications/words";
import { apiClient } from "../../lib/api-client/client";
import { ContentLoader } from '../../components/ui/ContentLoader';

function timeAgo(iso: string): string {
  const ms  = Date.now() - new Date(iso).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 1)  return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24)  return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function NotificationsPage() {
  const qc       = useQueryClient();
  const [filter, setFilter] = usePersistedState<"all" | "unread">('notifications.filter', "all");
  const [params, setParams] = useSearchParams();

  const { data, isLoading } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiClient.notifications.list(),
    refetchInterval: 30_000,
  });

  const notifications = data ?? [];
  const unreadCount   = notifications.filter((n) => !n.is_read).length;
  const visible       = filter === "unread" ? notifications.filter((n) => !n.is_read) : notifications;

  async function clearOne(id: string) {
    if (!(await appConfirm({ title: 'Remove this notification?', message: 'It leaves your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    qc.setQueryData<Notification[]>(["notifications"], (old) => (old ?? []).filter((x) => x.id !== id));
    await apiClient.notifications.clear(id).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function clearAll(onlyRead: boolean) {
    if (!(await appConfirm({ title: onlyRead ? 'Remove the read notifications?' : 'Remove all notifications?', message: 'They leave your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    qc.setQueryData<Notification[]>(["notifications"], (old) => (onlyRead ? (old ?? []).filter((x) => !x.is_read) : []));
    await apiClient.notifications.clearAll(onlyRead).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function markAllRead() {
    await apiClient.notifications.markAllRead();
    qc.invalidateQueries({ queryKey: ["notifications"] });
  }

  // An alert on the desktop links here with ?open=<id>: show that notification in full.
  const openId = params.get("open");
  useEffect(() => {
    if (!openId || !data) return;
    const n = data.find((x) => x.id === openId);
    if (n) void handleClick(n);
    setParams((p) => { const next = new URLSearchParams(p); next.delete("open"); return next; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, data]);

  async function handleClick(n: Notification) {
    if (!n.is_read) {
      await apiClient.notifications.markRead(n.id);
      qc.invalidateQueries({ queryKey: ["notifications"] });
    }
    openNotificationDetail(n);
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        title="Notifications"
        icon={<Bell className="w-5 h-5" />}
        subtitle={unreadCount > 0 ? <>{unreadCount} unread</> : 'You are all caught up'}
        actions={
          <>
            {unreadCount > 0 && (
              <button onClick={markAllRead} className="btn-neu !py-2 !px-4 !text-xs">
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
            )}
            {notifications.length > 0 && (
              <button onClick={() => clearAll(false)} className="btn-neu !py-2 !px-4 !text-xs max-md:hidden" title="Remove every notification from this list">
                <Trash2 className="w-3.5 h-3.5" /> Clear all
              </button>
            )}
            {notifications.some((n) => n.is_read) && unreadCount > 0 && (
              <button onClick={() => clearAll(true)} className="btn-neu !py-2 !px-4 !text-xs max-md:hidden" title="Remove only the ones you have already read">
                <Trash2 className="w-3.5 h-3.5" /> Clear read
              </button>
            )}
            {notifications.length > 0 && (
              <NeuSelect compact className="w-28 md:hidden" value="" placeholder="Clear" onChange={(v) => clearAll(v === 'read')}
                options={[{ value: 'all', label: 'Clear all' }, ...(notifications.some((n) => n.is_read) && unreadCount > 0 ? [{ value: 'read', label: 'Clear read' }] : [])]} />
            )}
            <div className="pill-tabs">
              {(["all", "unread"] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={`pill capitalize ${filter === f ? "active" : ""}`}>
                  {f}
                  {f === "unread" && unreadCount > 0 && (
                    <span className="rounded-full px-1.5 text-[10px] font-bold" style={{ background: filter === f ? "rgba(255,255,255,0.25)" : "#ef4444", color: "#ffffff" }}>
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </>
        }
      />

      <MyRequestsPanel />

      {isLoading && <ContentLoader />}

      {!isLoading && visible.length === 0 && (
        <div className="neu-card flex flex-col items-center py-16 text-center">
          <span className="icon-box !w-16 !h-16 mb-4 animate-float"><Bell className="w-7 h-7" /></span>
          <p className="font-bold" style={{ color: "var(--text-primary)" }}>
            {filter === "unread" ? "All caught up!" : "No notifications"}
          </p>
          <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
            {filter === "unread" ? "No unread notifications." : "Nothing in the last 30 days."}
          </p>
        </div>
      )}

      {visible.length > 0 && (
        <ul className="space-y-2.5">
          {visible.map((n) => {
            const look = notifLook(n.type);
            const Icon = look.Icon;
            return (
              <li key={n.id} className="relative">
                <button onClick={() => handleClick(n)} className={`row-card w-full text-left pr-12 ${n.is_read ? "" : "selected"}`}>
                  <span className={`bubble-ico tone-${look.tone}`}>
                    <Icon style={{ width: "1.2rem", height: "1.2rem" }} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm break-words" style={{ color: n.is_read ? "var(--text-muted)" : "var(--text-primary)", fontWeight: n.is_read ? 500 : 700 }}>
                      {headline(n)}
                    </p>
                    {n.body && <p className="mt-0.5 text-xs break-words max-md:line-clamp-2" style={{ color: "var(--text-muted)" }}>{shortText(n.body, 240)}</p>}
                    <p className="mt-0.5 text-xs" style={{ color: "var(--text-faint)" }}>{timeAgo(n.created_at)}</p>
                  </div>
                  {!n.is_read && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: "var(--brand)" }} aria-label="Unread" />}
                </button>
                <button onClick={() => clearOne(n.id)} className="nav-icon-btn !w-7 !h-7 !rounded-xl absolute right-3 top-1/2 -translate-y-1/2" title="Clear this notification" aria-label="Clear this notification">
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
