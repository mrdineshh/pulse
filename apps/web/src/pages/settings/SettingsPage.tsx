import { appConfirm } from '../../components/ConfirmHost';
import { useCanAnswerRequests } from '../../lib/permissions/useCanAnswerRequests';
import { RequestsToAnswer } from '../../features/tasks/RequestsToAnswer';
import { DeclinedRequests } from '../../features/tasks/DeclinedRequests';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { openFeatureGuide } from '../../components/FeatureGuideHost';
import { roleLabel } from '@taskapp/shared-types';
import {
  Building2,
  Camera,
  Loader2,
  Shield,
  AlertTriangle,
  User,
  BellRing,
  Send,
  Trash2,
  Download,
} from 'lucide-react';
import { MANDATORY_ALERT_TYPES, NOTIFICATION_CATEGORIES } from '@taskapp/shared-types';
import { useSessionStore } from '../../lib/auth/session-store';
import { useNotificationPreferences, useUpdateNotificationPreference, useUpdateProfile } from '../../features/settings/hooks';
import {
  useDepartments,
} from '../../features/tasks/hooks';
import { NeuSelect } from '../../components/NeuSelect';
import { apiClient } from '../../lib/api-client/client';
import { resolveActiveRoleName } from '../../lib/auth/roles';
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


  const activeRoleName = resolveActiveRoleName(currentUser);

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

  const [picked, setTab] = useState<'profile' | 'alerts' | 'requests'>(() => (typeof window !== 'undefined' && window.location.hash === '#requests' ? 'requests' : 'profile'));
  // (a link to the requests lands on the profile for somebody who has no requests page)
  const tab = picked === 'requests' && !canAnswer ? 'profile' : picked;
  // opened as /settings#requests (from the To answer badge or the assistant), also while this page is already open
  const { hash: locationHash } = useLocation();
  useEffect(() => { if (locationHash === '#requests') setTab('requests'); }, [locationHash]);
  const prefMap = new Map((preferences ?? []).map((p) => [`${p.type}:${p.channel}`, p.enabled]));

  const TABS = [
    { key: 'profile', label: 'Profile', hint: 'Name, picture, department', icon: User, tone: 'blue' },
    { key: 'alerts', label: 'Notifications', hint: 'Desktop alerts and email', icon: BellRing, tone: 'violet' },
    { key: 'requests', label: 'Requests', hint: 'Waiting for your answer', icon: Shield, tone: 'amber' },
  ] as const;

  return (
    <div className="space-y-5 animate-fade-in">
      {/* The person, as a banner */}
      <section className="m-profile hero-card !py-5">
        <div className="relative z-10 flex flex-wrap items-center gap-5">
          <div className="relative">
            {avatarUrl ? (
              <img src={avatarUrl} alt="Avatar" className="h-20 w-20 rounded-3xl object-cover ring-4 ring-white/40" />
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-3xl text-3xl font-extrabold" style={{ background: 'rgba(255,255,255,0.25)', color: '#fff' }}>
                {fullName.split(/\s+/).map((p) => p[0]).join('').toUpperCase().slice(0, 2)}
              </span>
            )}
            <button type="button" onClick={() => fileRef.current?.click()} disabled={uploadingAvatar} className="absolute -bottom-1.5 -right-1.5 flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-50" style={{ background: '#fff', color: 'var(--ink-blue)' }} title="Upload a picture">
              {uploadingAvatar ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-extrabold leading-tight">{currentUser?.full_name}</p>
            <p className="text-sm opacity-85 mt-0.5">
              {departments?.find((d) => d.id === (currentUser as any)?.primary_department_id)?.name ?? 'Your department'}
              {(currentUser as any)?.work_country ? ` · ${formatRegion((currentUser as any).work_country, (currentUser as any).work_state)}` : ''}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Array.from(new Set((currentUser?.roles ?? []).map((r: any) => (typeof r === 'string' ? r : r?.name)).filter(Boolean))).map((n: any, i: number) => (
                <span key={n} className={`chip ${['chip-blue', 'chip-violet', 'chip-teal', 'chip-amber'][i % 4]}`}>{roleLabel(n)}</span>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="inline-flex items-center gap-1.5 rounded-full px-4 min-h-[2.3rem] text-sm font-bold" style={{ background: '#fff', color: 'var(--ink-blue)' }} onClick={() => openFeatureGuide()}>All features</button>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] items-start">
        {/* Section menu */}
        <nav className="m-tabs neu-card side-stick !p-2" aria-label="Settings sections">
          {TABS.filter((t) => t.key !== 'requests' || canAnswer).map((t) => {
            const Icon = t.icon;
            const on = tab === t.key;
            return (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={on ? 'page' : undefined} className="list-row w-full text-left" style={on ? { background: 'var(--brand-soft)', boxShadow: 'inset 0 0 0 1px var(--brand-line)' } : undefined}>
                <span className={`tile tile-${t.tone} !w-9 !h-9`}><Icon className="w-4 h-4" /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold" style={{ color: on ? 'var(--brand-ink)' : 'var(--ink)' }}>{t.label}</span>
                  <span className="block text-[11px]" style={{ color: 'var(--ink-3)' }}>{t.hint}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-4 min-w-0">
          {tab === 'profile' && (
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <section className="neu-card">
                <div className="card-head"><h2>Your profile</h2>{savedMessage && <span className="chip chip-green">{savedMessage}</span>}</div>
        <form onSubmit={handleSaveProfile} className="space-y-4">
          {/* picture: shown in the banner above */}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => fileRef.current?.click()} disabled={uploadingAvatar} className="btn-neu !min-h-[2.1rem] !text-xs gap-1.5 disabled:opacity-50">
              {uploadingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />} {avatarUrl ? 'Change picture' : 'Add picture'}
            </button>
            {avatarUrl && <button type="button" onClick={removeAvatar} className="btn-danger !min-h-[2.1rem] !text-xs gap-1.5"><Trash2 className="w-3.5 h-3.5" /> Remove picture</button>}
          </div>
          {false && (
          <div className="flex items-center gap-4">
            <div className="relative">
              {avatarUrl ? (
                <img src={avatarUrl} alt="Avatar" className="h-16 w-16 rounded-full object-cover" style={{ boxShadow: "4px 4px 8px var(--neu-dark), -4px -4px 8px var(--neu-light)" }} />
              ) : (
                <span
                  className="flex h-16 w-16 items-center justify-center rounded-full text-2xl font-bold text-white"
                  style={{ background: "linear-gradient(135deg, #3d5bff, #3d5bff)" }}
                >
                  {fullName.split(/\s+/).map((p) => p[0]).join('').toUpperCase().slice(0, 2)}
                </span>
              )}
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploadingAvatar}
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full text-white disabled:opacity-50 transition-colors"
                style={{ background: "linear-gradient(135deg,#3d5bff,#3d5bff)", boxShadow: "0 2px 8px rgba(37,99,235,0.4)" }}
                title="Upload avatar"
              >
                {uploadingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
            </div>
            <div className="space-y-1">
              <p className="font-bold text-sm" style={{ color: "var(--text-primary)" }}>{currentUser?.full_name}</p>
              {avatarUrl && <button type="button" onClick={removeAvatar} className="text-xs font-semibold underline" style={{ color: 'var(--text-muted)' }}>Remove picture</button>}
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>{currentUser?.email}</p>
              {activeRoleName && (
                <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-[var(--surface)] text-[color:var(--ink)] border-2 border-blue-600 ">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                  {roleLabel(activeRoleName)}
                </span>
              )}
            </div>
          </div>

          )}
          {/* Full name */}
          <div>
            <label className="section-label">Full name</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="neu-input max-w-sm" />
          </div>

          {(currentUser as any)?.work_country && (
            <div>
              <label className="section-label">Work location</label>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                {formatRegion((currentUser as any).work_country, (currentUser as any).work_state)}
                <span className="ml-2 text-xs" style={{ color: "var(--text-faint)" }}>(set by your Admin)</span>
              </p>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button type="submit" disabled={updateProfile.isPending} className="btn-primary">
              {updateProfile.isPending ? 'Saving…' : 'Save profile'}
            </button>
            {savedMessage && <span className="text-xs font-medium" style={{ color: "var(--t-green)" }}>{savedMessage}</span>}
          </div>
        </form>
              </section>
              <div className="space-y-4 min-w-0">
      {DARK_THEME_ENABLED && <DarkToneCard />}
      {canPickOwnDepartment ? (
      <section className="neu-card !shadow-none">
        <h2 className="mb-1 text-base font-bold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <Building2 className="w-4 h-4" /> Department & Team
        </h2>
        <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>
          Your primary department determines which tasks and teammates are visible to you.
        </p>
        <form onSubmit={handleSaveDepartment} className="space-y-4">
          <div>
            <label className="section-label">Primary Department</label>
            <NeuSelect
              value={selectedDeptId}
              onChange={setSelectedDeptId}
              options={[
                { value: '', label: 'Select your department…' },
                ...(departments ?? []).map((d) => ({ value: d.id, label: d.name })),
              ]}
              disabled={deptSaving || departmentsLoading}
              placeholder="Select your department…"
              style={{ maxWidth: '24rem' }}
            />
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={deptSaving || !selectedDeptId} className="btn-primary gap-2">
              {deptSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {deptSaving ? 'Saving…' : 'Update department'}
            </button>
            {deptMessage && (
              <span className="text-xs font-medium" style={{ color: deptMessage.includes('success') ? '#10b981' : '#ef4444' }}>{deptMessage}</span>
            )}
          </div>
        </form>
      </section>
      ) : (
      <section className="neu-card !shadow-none">
        <h2 className="mb-1 text-base font-bold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <Building2 className="w-4 h-4" /> Department & Team
        </h2>
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          {departments?.find((d) => d.id === (currentUser as any)?.primary_department_id)?.name ?? 'Your department'}
          <span className="ml-2 text-xs" style={{ color: "var(--text-faint)" }}>(set by your Admin)</span>
        </p>
      </section>
      )}

              {!nativeApp && (
                <section className="max-md:!hidden neu-card flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <h2 className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>Pulse phone app</h2>
                    <p className="text-xs" style={{ color: 'var(--ink-2)' }}>
                      For Android phones. Download it here, then copy the file to the phone to install it.
                    </p>
                  </div>
                  <a href="/downloads/Pulse.apk" download="Pulse.apk" className="btn-primary gap-2"><Download className="w-4 h-4" /> Download Android app</a>
                </section>
              )}

              <section className="neu-card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold" style={{ color: 'var(--ink)' }}>Signed in on this device</h2>
                  <p className="text-xs" style={{ color: 'var(--ink-2)' }}>Sign out to end the session.</p>
                </div>
                <button
                  type="button"
                  className="btn-danger"
                  onClick={async () => {
                    await apiClient.auth.logout().catch(() => {});
                    useSessionStore.getState().clear();
                    window.location.href = '/login';
                  }}
                >
                  Sign out
                </button>
              </section>
            </div>
            </div>
          )}

          {tab === 'alerts' && (
            <>
      <section className="neu-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
              <BellRing className="w-4 h-4" /> {nativeApp ? 'Phone alerts' : 'Desktop Notifications'}
              {nativeApp ? null : desktopPerm === 'granted' && desktopEnabled
                ? <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-[var(--surface)] text-[color:var(--ink)] border-2 border-emerald-600 "><span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />Active</span>
                : desktopPerm === 'denied'
                ? <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-[var(--surface)] text-[color:var(--ink)] border-2 border-red-600 "><span className="w-1.5 h-1.5 rounded-full bg-red-600" />Blocked</span>
                : !desktopEnabled
                ? <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-[var(--surface)] text-[color:var(--ink)] border-2 border-slate-400 "><span className="w-1.5 h-1.5 rounded-full bg-slate-400" />Disabled</span>
                : <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-[var(--surface)] text-[color:var(--ink)] border-2 border-amber-500 "><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Permission Required</span>}
            </h2>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>{nativeApp ? 'Alerts reach this phone even when Pulse is closed. Switch them off in your phone settings.' : 'Alerts while Pulse is open in a tab.'}</p>
          </div>

          {!nativeApp && <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const val = !desktopEnabled;
                setDesktopEnabled(val);
                setDesktopNotificationEnabled(val);
                if (val && desktopPerm === 'default') {
                  const p = await requestDesktopNotificationPermission();
                  setDesktopPerm(p);
                }
              }}
              className={`neu-toggle ${desktopEnabled ? 'on' : ''}`}
              role="switch"
              aria-checked={desktopEnabled}
            />
          </div>}
        </div>

        {desktopPerm === 'denied' && !nativeApp && (
          <div className="mt-3 rounded-xl p-3 text-xs flex items-start gap-2" style={{ background: "color-mix(in srgb, rgb(245,158,11) 17%, var(--surface))", border: "1px solid rgba(245,158,11,0.2)", color: "var(--t-amber)" }}>
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Browser notifications are blocked in your browser settings</p>
              <p className="mt-0.5 text-amber-700 dark:text-amber-400">
                Set <strong>Notifications</strong> to <strong>Allow</strong> from the lock icon, then refresh.
              </p>
            </div>
          </div>
        )}

        <div className="mt-4 pt-4 flex flex-wrap items-center justify-between gap-3" style={{ borderTop: "1px solid rgba(0,0,0,0.05)" }}>
          <button
            type="button"
            disabled={testingNotif}
            onClick={async () => {
              setTestingNotif(true); setTestResult(null);
              try {
                if (nativeApp) {
                  const r = await apiClient.notifications.webPushTest();
                  setTestResult(r.phone > 0 ? { success: true, text: 'Test alert sent to your phone.' } : { success: false, text: 'No alert reached this phone. Allow notifications for Pulse in your phone settings.' });
                  return;
                }
                if (!desktopEnabled) { setTestResult({ success: false, text: 'Switch desktop alerts on first.' }); return; }
                const ok = await triggerTestNotification();
                const currPerm = getDesktopNotificationPermission();
                setDesktopPerm(currPerm);
                setTestResult(ok ? { success: true, text: 'Test notification sent! Check your desktop.' } : { success: false, text: currPerm === 'denied' ? 'Blocked by browser — allow in address bar.' : 'Could not dispatch. Check system settings.' });
              } catch (err: any) { setTestResult({ success: false, text: err?.message || 'Error' }); }
              finally { setTestingNotif(false); setTimeout(() => setTestResult(null), 6000); }
            }}
            className="btn-neu text-xs gap-1.5"
          >
            {testingNotif ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {testingNotif ? 'Sending…' : 'Send Test Notification'}
          </button>
          {testResult && <span className="text-xs font-medium" style={{ color: testResult.success ? '#10b981' : '#ef4444' }}>{testResult.text}</span>}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg">Notification preferences</h2>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
            The bell is always on. Choose where else each kind reaches you.
          </p>
        </div>
        <div className="space-y-2.5">
          {NOTIFICATION_CATEGORIES.map((cat) => {
            const stateOf = (channel: 'push' | 'email') => {
              const values = cat.types.filter((t) => !(MANDATORY_ALERT_TYPES as string[]).includes(t)).map((t) => prefMap.get(`${t}:${channel}`) ?? true);
              return values.every(Boolean) ? 'on' : values.some(Boolean) ? 'some' : 'off';
            };
            const toggle = (channel: 'push' | 'email') => {
              const turnOn = stateOf(channel) !== 'on';
              updatePreference.mutate(cat.types.filter((t) => !(MANDATORY_ALERT_TYPES as string[]).includes(t)).map((type) => ({ type, channel, enabled: turnOn })));
            };
            return (
              <div key={cat.key} className="neu-card !p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1" style={{ minWidth: "14rem" }}>
                  <p className="text-sm font-bold" style={{ color: "var(--text-primary)" }}>{cat.label}</p>
                  <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{cat.hint}</p>
                </div>
                <div className="flex items-center gap-6 shrink-0">
                  {([['push', 'Desktop alert'], ['email', 'Email']] as const).map(([channel, label]) => {
                    const state = stateOf(channel);
                    return (
                      <label key={channel} className="flex flex-col items-center gap-1 cursor-pointer select-none">
                        <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--text-faint)" }}>{label}</span>
                        <button type="button" role="switch" aria-checked={state === 'on'} aria-label={`${label}: ${cat.label}`} onClick={() => toggle(channel)} className={`neu-toggle ${state === 'on' ? 'on' : ''}`} style={state === 'some' ? { opacity: 0.6 } : undefined} />
                        {state === 'some' && <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>some on</span>}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

            </>
          )}

          {tab === 'requests' && canAnswer && (
            <>
              <RequestsToAnswer showEmpty />
              <DeclinedRequests />
            </>
          )}

        </div>
      </div>
    </div>
  );
}


/** The dark theme comes in two styles: deep blue (the default) and neutral near-black. Only visible in the dark theme. */
function DarkToneCard() {
  const { tone, choose } = useDarkTone();
  return (
    <section className="neu-card !shadow-none">
      <h2 className="mb-1 text-base font-bold" style={{ color: 'var(--text-primary)' }}>Dark theme style</h2>
      <p className="mb-3 text-sm" style={{ color: 'var(--ink-3)' }}>Used when the dark theme is on.</p>
      <div className="seg">
        <button type="button" aria-pressed={tone === 'navy'} onClick={() => choose('navy')} className="seg-btn">Deep blue</button>
        <button type="button" aria-pressed={tone === 'graphite'} onClick={() => choose('graphite')} className="seg-btn">Near-black</button>
      </div>
    </section>
  );
}
