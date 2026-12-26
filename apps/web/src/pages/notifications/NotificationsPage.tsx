import { Flow } from '../../components/ui/useFlow';
import { appConfirm } from '../../components/ConfirmHost';
import { MyRequestsPanel } from "../../features/tasks/MyRequestsPanel";
import { useEffect, useState } from "react";
import { usePersistedState } from "../../lib/utils/usePersisted";
import { PageHeader } from "../../components/ui/PageHeader";
import { useSearchParams } from "react-router-dom";
import { openNotificationDetail } from "../../components/NotificationDetail";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, CheckCheck, Trash2, X,
} from "lucide-react";
import type { Notification } from "@taskapp/shared-types";
import { groupOf, NOTE_GROUPS as GROUPS, NoteRow, type NoteGroup as Group } from "../../components/NoteRow";
import { collapse } from "../../lib/motion/pulse";
import { apiClient } from "../../lib/api-client/client";
import { ContentLoader } from '../../components/ui/ContentLoader';

export function NotificationsPage() {
  const qc       = useQueryClient();
  const [filter, setFilter] = usePersistedState<"all" | "unread" | Group>('notifications.filter', "all");
  const [picked, setPicked] = useState<string[]>([]);
  const [params, setParams] = useSearchParams();

  const { data, isLoading } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiClient.notifications.list(),
    refetchInterval: 30_000,
  });

  const notifications = data ?? [];
  const unreadCount   = notifications.filter((n) => !n.is_read).length;
  const inTab = (n: Notification, f: typeof filter) => f === "all" || (f === "unread" ? !n.is_read : groupOf(n as any) === f);
  const visible = notifications.filter((n) => inTab(n, filter));
  const chosen = visible.filter((n) => picked.includes(n.id));
  const count = (f: typeof filter) => notifications.filter((n) => inTab(n, f)).length;
  const tabs = ([['all', 'All'], ['unread', 'Not read'], ...GROUPS.map(([k, label]) => [k, label] as const)] as const).filter(([k]) => k === 'all' || k === 'unread' || count(k) > 0);

  async function readChosen() {
    await Promise.all(chosen.filter((n) => !n.is_read).map((n) => apiClient.notifications.markRead(n.id).catch(() => undefined)));
    setPicked([]);
    qc.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function clearChosen() {
    if (!(await appConfirm({ title: `Remove ${chosen.length} notification${chosen.length === 1 ? '' : 's'}?`, message: 'They leave your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    const ids = new Set(chosen.map((n) => n.id));
    await Promise.all([...ids].map((id) => collapse(document.querySelector(`main [data-note="${id}"]`))));
    qc.setQueryData<Notification[]>(["notifications"], (old) => (old ?? []).filter((x) => !ids.has(x.id)));
    await Promise.all([...ids].map((id) => apiClient.notifications.clear(id).catch(() => undefined)));
    setPicked([]);
    qc.invalidateQueries({ queryKey: ["notifications"] });
  }

  async function clearOne(id: string) {
    if (!(await appConfirm({ title: 'Remove this notification?', message: 'It leaves your list for good.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    await collapse(document.querySelector(`main [data-note="${id}"]`));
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

  const anyRead = notifications.some((n) => n.is_read);

  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" icon={<Bell className="w-5 h-5" />} subtitle="What happened and what needs you. Pick a subject to read it." />

      <div className="stack">
        {notifications.length > 0 && (
          <div className="row noteacts">
            <button type="button" className="btn small" disabled={unreadCount === 0} onClick={() => void markAllRead()}>Mark all as read</button>
            <button type="button" className="btn small" disabled={!anyRead} onClick={() => void clearAll(true)}>Clear read</button>
            <button type="button" className="btn small danger" onClick={() => void clearAll(false)}>Delete all</button>
          </div>
        )}

        <MyRequestsPanel />

        {notifications.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg n-tabs" role="group" aria-label="Kind">
              {tabs.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setPicked([]); }}>
                  {label}<small>{count(k)}</small>
                </button>
              ))}
            </div>
            {chosen.length > 0 && (
              <div className="n-selbar" role="toolbar" aria-label="Selected notifications">
                <b>{chosen.length} selected</b>
                {chosen.some((n) => !n.is_read) && <button type="button" className="btn small" onClick={() => void readChosen()}><CheckCheck className="w-3.5 h-3.5" /> Mark read</button>}
                <button type="button" className="btn small danger" onClick={() => void clearChosen()}><Trash2 className="w-3.5 h-3.5" /> Remove</button>
                <button type="button" className="nav-icon-btn !w-7 !h-7" aria-label="Clear the selection" onClick={() => setPicked([])}><X className="w-3.5 h-3.5" /></button>
              </div>
            )}
          </div>
        )}

        {isLoading && <ContentLoader />}

        {!isLoading && visible.length === 0 && (
          <section className="card flex flex-col items-center py-16 text-center">
            <span className="icon-box !w-16 !h-16 mb-4 animate-float"><Bell className="w-7 h-7" /></span>
            <p className="font-bold">{filter === "unread" || filter === "all" ? "You are all caught up" : "Nothing in this tab"}</p>
            <p className="text-sm mt-1 muted">Nothing here.</p>
          </section>
        )}

        {GROUPS.map(([g, title, Icon]) => {
          const list = visible.filter((n) => groupOf(n as any) === g);
          if (list.length === 0) return null;
          return (
            <section key={g} className={`card reveal k-${g}`}>
              <header><h2 className="row"><span className="hicon"><Icon className="w-4 h-4" /></span>{title}</h2><span className="chip">{list.length}</span></header>
              <Flow items={list} size={8} className="notes" resetKey={filter}>
                {(n) => {
                  const on = picked.includes(n.id);
                  return <NoteRow key={n.id} n={n} picked={on} onPick={() => setPicked((p) => (on ? p.filter((x) => x !== n.id) : [...p, n.id]))} onOpen={() => void handleClick(n)} onDelete={() => void clearOne(n.id)} />;
                }}
              </Flow>
            </section>
          );
        })}
      </div>
    </div>
  );
}
