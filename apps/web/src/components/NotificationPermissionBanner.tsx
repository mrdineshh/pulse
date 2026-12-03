import { useState } from 'react';
import { Bell, BellOff, X } from 'lucide-react';
import { subscribeWebPush } from '../lib/notifications/webPush';

const SNOOZE_KEY = 'pulse.notif.banner.snoozedAt';
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
const NEVER_KEY = 'pulse.notif.banner.never';

function snoozed(): boolean {
  try {
    if (localStorage.getItem(NEVER_KEY) === '1') return true;
    const t = Number(localStorage.getItem(SNOOZE_KEY));
    return !!t && Date.now() - t < SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * Asks people to switch on alerts, on every page, until they have. The browser only allows the permission question
 * to be asked from a click, so this button is the one place it is asked. "Not now" hides it for a day only, because
 * a person who never turned alerts on would otherwise never hear about anything while Pulse is closed.
 */
export function NotificationPermissionBanner() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [perm, setPerm] = useState<NotificationPermission>(() => (supported ? Notification.permission : 'denied'));
  const [hidden, setHidden] = useState(snoozed);
  const [busy, setBusy] = useState(false);

  if (!supported || perm === 'granted' || hidden) return null;
  const blocked = perm === 'denied';

  async function enable() {
    setBusy(true);
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p === 'granted') await subscribeWebPush();
    } finally {
      setBusy(false);
    }
  }

  function never() {
    try { localStorage.setItem(NEVER_KEY, '1'); } catch { /* ignore */ }
    setHidden(true);
  }

  function snooze() {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now())); } catch { /* ignore */ }
    setHidden(true);
  }

  return (
    <div className="perm-banner mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 animate-fade-in">
      {blocked ? <BellOff className="h-4 w-4 shrink-0" style={{ color: 'var(--t-blue)' }} /> : <Bell className="h-4 w-4 shrink-0" style={{ color: 'var(--t-blue)' }} />}
      <p className="min-w-0 flex-1 text-[13px]" style={{ color: 'var(--text-primary)' }}>
        <b>{blocked ? 'Alerts are blocked in this browser.' : 'Turn on alerts so you do not miss anything.'}</b>{' '}
        <span style={{ color: 'var(--text-muted)' }}>
          {blocked ? 'Allow Notifications from the lock icon, then reload.' : 'Get alerts even when Pulse is closed.'}
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        {!blocked && (
          <button onClick={enable} disabled={busy} className="btn-primary !min-h-0 !px-3 !py-1.5 !text-xs gap-1.5 disabled:opacity-60">
            <Bell className="h-3.5 w-3.5" />
            {busy ? 'Asking…' : 'Turn on'}
          </button>
        )}
        <button onClick={never} className="text-xs font-bold hover:underline" style={{ color: 'var(--ink-3)' }}>Do not ask again</button>
        <button onClick={snooze} className="nav-icon-btn !h-7 !w-7" title="Hide for 30 days" aria-label="Hide for 30 days">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
