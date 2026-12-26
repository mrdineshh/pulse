import { appConfirm } from '../../components/ConfirmHost';
import { useCanAnswerRequests } from '../../lib/permissions/useCanAnswerRequests';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Avatar } from '../../components/ui/Avatar';
import { LeaveButton } from '../../features/tasks/LeaveButton';
import { useViewOnly } from '../../lib/permissions/useViewOnly';
import { fmtYmd } from '../../lib/utils/dates';
import { openFeatureGuide } from '../../components/FeatureGuideHost';
import { roleLabel } from '@taskapp/shared-types';
import { BellRing, Camera, Check, Download, Inbox, Loader2, LogOut, Sparkles, X } from 'lucide-react';
import { MANDATORY_ALERT_TYPES, NOTIFICATION_CATEGORIES } from '@taskapp/shared-types';
import { useSessionStore } from '../../lib/auth/session-store';
import { signOut } from '../../lib/auth/signOut';
import { RoleSwitcher } from '../../app/RoleSwitcher';
import { useNotificationPreferences, useUpdateNotificationPreference, useUpdateProfile } from '../../features/settings/hooks';
import {
  useDepartments,
} from '../../features/tasks/hooks';
import { NeuSelect } from '../../components/NeuSelect';
import { apiClient } from '../../lib/api-client/client';
import {
  isDesktopNotificationEnabled,
  setDesktopNotificationEnabled,
  getDesktopNotificationPermission,
  requestDesktopNotificationPermission,
  triggerTestNotification,
} from '../../lib/notifications/desktop-notifications';
import { formatRegion } from '../../lib/utils/region';
import { useDarkTone } from '../../lib/theme/useDarkTone';
import { DARK_THEME_ENABLED } from '../../lib/theme/useTheme';
import { isNativeApp } from '../../lib/native/platform';
import { signedInAppLink } from '../../lib/native/browserSignIn';

export function SettingsPage() {
  const nativeApp = isNativeApp();
  const currentUser = useSessionStore((s) => s.currentUser);
  const setCurrentUser = useSessionStore((s) => s.setCurrentUser);
  const accessToken = useSessionStore((s) => s.accessToken);
  const refreshToken = useSessionStore((s) => s.refreshToken);
  const setTokens = useSessionStore((s) => s.setTokens);
  const updateProfile = useUpdateProfile();
  const { data: preferences } = useNotificationPreferences();
  const updatePreference = useUpdateNotificationPreference();
  const { data: departments, isLoading: departmentsLoading } = useDepartments();
  const fileRef = useRef<HTMLInputElement>(null);

  // an Android browser (not the app itself) can sign the installed app in with this session
  const androidBrowser = !nativeApp && /Android/i.test(navigator.userAgent);
  const [appLink, setAppLink] = useState<string | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  async function openSignedInApp() {
    setOpening(true); setAppError(null);
    try {
      // a fresh session for the app; this browser keeps its own
      const fresh = await apiClient.auth.refresh(useSessionStore.getState().refreshToken ?? '');
      const link = signedInAppLink(fresh.refresh_token);
      setAppLink(link);
      window.location.href = link;
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Could not open the app. Sign out here, sign in again and retry.');
    } finally { setOpening(false); }
  }

  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [deptSaving, setDeptSaving] = useState(false);
  const [deptMessage, setDeptMessage] = useState<string | null>(null);

  // Only regular employees pick their own department; everyone else's is set by an Admin.
  const canAnswer = useCanAnswerRequests();
  const canPickOwnDepartment = Boolean(currentUser?.roles?.length) && currentUser!.roles.every((r: any) => (typeof r === 'string' ? r : r?.name) === 'Employee');


  const [desktopEnabled, setDesktopEnabled] = useState<boolean>(() => isDesktopNotificationEnabled());
  const [desktopPerm, setDesktopPerm] = useState<NotificationPermission>(() => getDesktopNotificationPermission());
  const [testingNotif, setTestingNotif] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!currentUser) return;
    setFullName(currentUser.full_name);
    setAvatarUrl(currentUser.avatar_url ?? '');
    setSelectedDeptId((currentUser as any)?.primary_department_id ?? '');
  }, [currentUser]);

  async function testAlert() {
    setTestingNotif(true); setTestResult(null);
    try {
      if (nativeApp) {
        const r = await apiClient.notifications.webPushTest();
        setTestResult(r.phone > 0 ? { success: true, text: 'Test alert sent to your phone.' } : { success: false, text: 'No alert reached this phone. Allow notifications for Pulse in your phone settings.' });
        return;
      }
      if (!desktopEnabled) { setTestResult({ success: false, text: 'Switch desktop alerts on first.' }); return; }
      const ok = await triggerTestNotification();
      const perm = getDesktopNotificationPermission();
      setDesktopPerm(perm);
      setTestResult(ok ? { success: true, text: 'Test notification sent! Check your desktop.' } : { success: false, text: perm === 'denied' ? 'Blocked by browser — allow in address bar.' : 'Could not dispatch. Check system settings.' });
    } catch (err) { setTestResult({ success: false, text: err instanceof Error ? err.message : 'Error' }); }
    finally { setTestingNotif(false); setTimeout(() => setTestResult(null), 6000); }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    await updateProfile.mutateAsync({ full_name: fullName, avatar_url: avatarUrl || null });
    setSavedMessage('Profile updated.');
    setTimeout(() => setSavedMessage(null), 3000);
  }

  async function removeAvatar() {
    if (!(await appConfirm({ title: 'Remove your picture?', message: 'Your initials are shown instead.', confirmLabel: 'Remove', variant: 'danger' }))) return;
    await updateProfile.mutateAsync({ avatar_url: null });
    setAvatarUrl('');
    setSavedMessage('Picture removed.');
    setTimeout(() => setSavedMessage(null), 3000);
  }

  async function handleAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate: images only, max 5 MB before encoding
    if (!file.type.startsWith('image/')) {
      setSavedMessage('Only image files are allowed for avatars.');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSavedMessage('Image must be under 5 MB. Please choose a smaller file.');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setUploadingAvatar(true);
    try {
      // Resize image to max 256×256 via canvas to keep the base64 payload small.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(objectUrl);
          const MAX = 192;
          const scale = Math.min(1, MAX / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Image load failed')); };
        img.src = objectUrl;
      });
      // saved at once: it must not depend on pressing Save profile afterwards, or a refresh would lose it
      await updateProfile.mutateAsync({ avatar_url: dataUrl });
      setAvatarUrl(dataUrl);
      setSavedMessage('Picture saved.');
      setTimeout(() => setSavedMessage(null), 3000);
    } catch (err) {
      setSavedMessage(err instanceof Error ? err.message : 'Avatar read failed');
    } finally {
      setUploadingAvatar(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }


  async function handleSaveDepartment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDeptId || !currentUser) return;
    setDeptSaving(true);
    setDeptMessage(null);
    try {
      const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
      const res = await fetch(`${apiBase}/api/v1/me/department`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ department_id: selectedDeptId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? body?.message ?? 'Could not update department');
      }

      const resData = await res.json().catch(() => ({}));
      if (resData.access_token && resData.refresh_token) {
        setTokens(resData.access_token, resData.refresh_token);
      } else if (refreshToken) {
        try {
          const refreshRes = await fetch(`${apiBase}/api/v1/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken }),
          });
          if (refreshRes.ok) {
            const tokens = await refreshRes.json();
            setTokens(tokens.access_token, tokens.refresh_token);
          }
        } catch {
          // Non-fatal — department is saved; user can reload to pick up new token.
        }
      }

      const me = await apiClient.me.get();
      setCurrentUser(me as never);
      setDeptMessage('Department updated successfully.');
      setTimeout(() => setDeptMessage(null), 3000);
    } catch (err) {
      setDeptMessage(err instanceof Error ? err.message : 'Failed to update department');
    } finally {
      setDeptSaving(false);
    }
  }

  const [tab, setTab] = useState<'profile' | 'alerts'>('profile');
  // older links (the assistant, saved bookmarks) point at /settings#requests: the list now has its own page
  const { hash } = useLocation();
  const prefMap = new Map((preferences ?? []).map((p) => [`${p.type}:${p.channel}`, p.enabled]));
  const roles = Array.from(new Set((currentUser?.roles ?? []).map((r: any) => (typeof r === 'string' ? r : r?.name)).filter(Boolean))) as string[];
  const deptName = departments?.find((d) => d.id === (currentUser as any)?.primary_department_id)?.name ?? 'No department';
  const region = (currentUser as any)?.work_country ? formatRegion((currentUser as any).work_country, (currentUser as any).work_state) : '';
  const viewOnly = useViewOnly();
  const mayTakeLeave = !viewOnly && roles.some((r) => r === 'Employee' || r === 'Manager' || r === 'Head');
  const { data: leave = [] } = useQuery({ queryKey: ['leave', 'mine'], queryFn: () => apiClient.leave.mine() });
  if (hash === '#requests' && canAnswer) return <Navigate to="/requests" replace />;

  return (
    <div>
      <section className="profile card">
        <span className="shot-av">
          <Avatar name={currentUser?.full_name ?? ''} userId={currentUser?.id} size={74} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploadingAvatar} aria-label="Change picture" title="Change picture">{uploadingAvatar ? <Loader2 className="i animate-spin" /> : <Camera className="i" />}</button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
        </span>
        <div className="who-is">
          <h1>{currentUser?.full_name}</h1>
          <p>{deptName}</p>
          <div className="row">{roles.map((r) => <span key={r} className="chip">{roleLabel(r)}</span>)}</div>
          {savedMessage && <p className="small" role="status">{savedMessage}</p>}
        </div>
        <div className="row">
          {canAnswer && <Link to="/requests" className="btn"><Inbox className="i" />Requests</Link>}
          <button type="button" className="btn" onClick={() => openFeatureGuide()}><Sparkles className="i" />All features</button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={uploadingAvatar}><Camera className="i" />{avatarUrl ? 'Change picture' : 'Add picture'}</button>
          {avatarUrl && <button type="button" className="btn" onClick={removeAvatar}><X className="i" />Remove picture</button>}
          <button type="button" className="btn" onClick={() => void signOut()}><LogOut className="i" />Sign out</button>
        </div>
      </section>

      <div className="stack">
        <div className="seg" role="group" aria-label="Settings sections" style={{ justifySelf: 'start', alignSelf: 'flex-start' }}>
          {([['profile', 'Profile'], ['alerts', 'Notifications']] as const).map(([k, label]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>)}
        </div>

        {tab === 'profile' ? (
          <div className="quad">
            <section className="card reveal">
              <header><h2 className="row">Your profile</h2></header>
              <form className="stack" onSubmit={handleSaveProfile}>
                <label className="stack" style={{ gap: 6 }}><b className="small">Full name</b><input className="field" value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
                <label className="stack" style={{ gap: 6 }}><b className="small">E-mail</b><input className="field" value={currentUser?.email ?? ''} disabled /></label>
                <div className="row"><button type="submit" className="btn primary" disabled={updateProfile.isPending}><Check className="i" />{updateProfile.isPending ? 'Saving…' : 'Save profile'}</button></div>
              </form>
            </section>

            <section className="card reveal">
              <header><h2 className="row">Department and team</h2></header>
              <form className="stack" onSubmit={handleSaveDepartment}>
                <label className="stack" style={{ gap: 6 }}>
                  <b className="small">Primary department</b>
                  {canPickOwnDepartment
                    ? <NeuSelect value={selectedDeptId} onChange={setSelectedDeptId} options={[{ value: '', label: 'Select your department…' }, ...(departments ?? []).map((d) => ({ value: d.id, label: d.name }))]} disabled={deptSaving || departmentsLoading} style={{ width: '100%' }} />
                    : <input className="field" value={deptName} disabled title="Set by your Admin" />}
                </label>
                {region && <p className="small muted">Work location: {region} (set by your Admin)</p>}
                <RoleSwitcher />
                {canPickOwnDepartment && <div className="row"><button type="submit" className="btn primary" disabled={deptSaving || !selectedDeptId}><Check className="i" />{deptSaving ? 'Saving…' : 'Update department'}</button></div>}
                {deptMessage && <p className="small" role="status">{deptMessage}</p>}
              </form>
            </section>

            <section className="card reveal">
              <header><h2 className="row">This device</h2></header>
              {!nativeApp && (
                <div className="row between setline">
                  <div><b>Pulse phone app</b><div className="small muted">{androidBrowser ? 'Install it, then open it signed in.' : 'For Android phones.'}</div></div>
                  <span className="row">
                    <a href="/downloads/Pulse.apk" download="Pulse.apk" className="btn primary"><Download className="i" />Download Android app</a>
                    {androidBrowser && <button type="button" className="btn" onClick={() => void openSignedInApp()} disabled={opening}>{opening ? 'Opening…' : 'Open the app, signed in'}</button>}
                  </span>
                </div>
              )}
              {appError && <p className="small" role="alert">{appError}</p>}
              {appLink && <p className="small muted">Nothing opened? Install the app first, then <a href={appLink} className="underline">tap here</a>.</p>}
              <div className="row between setline">
                <div><b>Signed in on this device</b><div className="small muted">Sign out to end the session.</div></div>
                <button type="button" className="btn small" onClick={() => void signOut()}><LogOut className="i" />Sign out</button>
              </div>
            </section>

            {(mayTakeLeave || leave.length > 0) && (
              <section className="card reveal">
                <header><h2 className="row">Days away</h2>{mayTakeLeave && <LeaveButton label="Add days" />}</header>
                {leave.length ? (
                  <div className="tbl" style={{ ['--n' as string]: 1 }}>
                    <div className="tr th"><span>From</span><span>To</span></div>
                    {leave.slice(0, 5).map((l) => (
                      <div className="tr" key={l.id}><div data-label="From">{fmtYmd(l.from_date.slice(0, 10))}</div><div data-label="To">{fmtYmd(l.to_date.slice(0, 10))}</div></div>
                    ))}
                  </div>
                ) : <p className="small muted">No days away recorded.</p>}
              </section>
            )}
            {DARK_THEME_ENABLED && <DarkToneCard />}
          </div>
        ) : (
          <section className="card reveal">
            <header><h2 className="row">What reaches you</h2></header>
            {nativeApp ? (
              <div className="row between setline"><div><b>Phone alerts</b><div className="small muted">Alerts reach this phone even when Pulse is closed. Switch them off in your phone settings.</div></div></div>
            ) : (
              <div className="row between setline">
                <div>
                  <b>Desktop notifications</b>
                  <div className="small muted">{desktopPerm === 'denied' ? 'Blocked by your browser. Allow Notifications from the lock icon, then refresh.' : 'Alerts while Pulse is open in a tab. The bell is always on.'}</div>
                </div>
                <button type="button" className="btn small toggle" aria-pressed={desktopEnabled} onClick={async () => {
                  const val = !desktopEnabled;
                  setDesktopEnabled(val);
                  setDesktopNotificationEnabled(val);
                  if (val && desktopPerm === 'default') setDesktopPerm(await requestDesktopNotificationPermission());
                }}><BellRing className="i" />{desktopEnabled ? 'On' : 'Turn on'}</button>
              </div>
            )}
            <div className="row between setline">
              <div><b>Check that it works</b><div className="small muted" role="status">{testResult?.text ?? 'Sends one alert to you.'}</div></div>
              <button type="button" className="btn small" disabled={testingNotif} onClick={testAlert}><BellRing className="i" />{testingNotif ? 'Sending…' : 'Send test notification'}</button>
            </div>
            <div className="list">
              {NOTIFICATION_CATEGORIES.map((cat) => {
                const types = cat.types.filter((t) => !(MANDATORY_ALERT_TYPES as string[]).includes(t));
                const stateOf = (channel: 'push' | 'email') => {
                  const values = types.map((t) => prefMap.get(`${t}:${channel}`) ?? true);
                  return values.every(Boolean) ? 'on' : values.some(Boolean) ? 'some' : 'off';
                };
                return (
                  <div className="item told" key={cat.key}>
                    <div><b>{cat.label}</b><div className="small muted">{cat.hint}</div></div>
                    {([['push', 'Desktop'], ['email', 'Email']] as const).map(([channel, label]) => (
                      <label className="check" key={channel}>
                        <input type="checkbox" aria-label={`${label}: ${cat.label}`} checked={stateOf(channel) === 'on'}
                          ref={(el) => { if (el) el.indeterminate = stateOf(channel) === 'some'; }}
                          onChange={() => { const enabled = stateOf(channel) !== 'on'; updatePreference.mutate(types.map((type) => ({ type, channel, enabled }))); }} />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}


/** The dark theme comes in two styles: deep blue (the default) and neutral near-black. Only visible in the dark theme. */
function DarkToneCard() {
  const { tone, choose } = useDarkTone();
  return (
    <section className="card">
      <h2 className="mb-1 text-base font-bold" style={{ color: 'var(--text-primary)' }}>Dark theme style</h2>
      <p className="mb-3 text-sm" style={{ color: 'var(--ink-3)' }}>Used when the dark theme is on.</p>
      <div className="seg">
        <button type="button" aria-pressed={tone === 'navy'} onClick={() => choose('navy')} className="seg-btn">Deep blue</button>
        <button type="button" aria-pressed={tone === 'graphite'} onClick={() => choose('graphite')} className="seg-btn">Near-black</button>
      </div>
    </section>
  );
}
