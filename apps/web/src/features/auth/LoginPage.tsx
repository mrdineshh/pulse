import { PulseLogo } from '../../components/PulseLogo';
import { useEffect, useMemo, useState } from "react";
import { hideBootSplash } from "../../lib/bootSplash";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../lib/api-client/client";
import { useSessionStore } from "../../lib/auth/session-store";
import { finishGoogleRedirect, firebaseEnabled, signInWithGoogle, startGoogleRedirect } from "../../lib/firebase/client";
import { isNativeApp } from "../../lib/native/platform";
import { HANDOVER_EVENT, SESSION_PREFIX, handoverRequest, sealForApp, startBrowserSignIn, takeHandoverToken } from "../../lib/native/browserSignIn";
import { Spinner } from "../../components/Spinner";
import { CalendarClock, ListChecks, Mail, RefreshCw, Sparkles, Trophy } from "lucide-react";

/** What the sign-in page says Pulse is for. */
const FEATURES = [
  { icon: ListChecks, tone: "blue", title: "Tasks and calls", text: "Plan, assign and log customer calls." },
  { icon: CalendarClock, tone: "teal", title: "Timeline and timesheet", text: "Hours counted day by day." },
  { icon: Trophy, tone: "amber", title: "Scorecard", text: "Marks and medals for the work done." },
  { icon: Sparkles, tone: "violet", title: "Ask Pulse", text: "Quick answers about your work." },
];

/**
 * The sign-in page.
 * Google Sign-In used in prod; dev form only when VITE_ENABLE_DEV_LOGIN=true.
 *
 * Firebase popup auth is inherently prone to transient errors (network blips,
 * popup-blocked, Firebase internal timeouts). The handler auto-retries once on
 * recoverable errors and exposes a manual Retry button on persistent failures
 * so users never need to reload the page.
 */
/** Remembers, for this one phone sign-in, that the page already went to Google once, so a cancelled sign-in does not loop. */
const handoverTriedKey = (state: string) => `pulse.handover.tried.${state}`;

export function LoginPage() {
  const [email, setEmail]       = useState("");
  const [error, setError]       = useState<string | null>(null);
  const [loading, setLoading]   = useState(false);
  const { setTokens, setCurrentUser, currentUser } = useSessionStore();
  const navigate = useNavigate();
  useEffect(() => { hideBootSplash(); }, []);

  // Phone app: the Google sign-in runs in the phone's browser. This page is then used in two places:
  //  - in the phone's browser (opened by the app, "handover" is set): sign in with Google, then pass the result back to the app;
  //  - in the app: start that, and pick the result up when the app comes to the front again.
  const handover = useMemo(() => (isNativeApp() ? null : handoverRequest()), []);
  const [backLink, setBackLink] = useState<string | null>(null);
  // this browser is already signed in to Pulse: the app can be signed in with one tap, without going to Google
  const signedInHere = handover ? (currentUser as { full_name?: string; email?: string } | null) : null;

  /** Seals what the app needs, shows the "Open the Pulse app" link and opens it. */
  async function openApp(result: string) {
    const link = await sealForApp(handover!, result);
    setBackLink(link);
    window.location.href = link;
  }

  async function continueAsMe() {
    setLoading(true); setError(null);
    try {
      const { refreshToken } = useSessionStore.getState();
      const fresh = await apiClient.auth.refresh(refreshToken ?? '');
      await openApp(SESSION_PREFIX + fresh.refresh_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally { setLoading(false); }
  }

  // Only on a developer's own machine (the vite dev server). A built site can never show it, whatever settings the build picked up.
  // (It is also left out when the local screens are looking at the live server, which refuses it.)
  const devLoginEnabled = import.meta.env.DEV && import.meta.env.VITE_HIDE_DEV_LOGIN !== "true";

  async function finishLogin(accessToken: string, refreshToken: string) {
    setTokens(accessToken, refreshToken);
    const me = await apiClient.me.get();
    setCurrentUser(me as never);
    navigate("/", { replace: true });
  }

  async function handleDevLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) { setError("Please enter your email address"); return; }
    setLoading(true); setError(null);
    try {
      const { access_token, refresh_token } = await apiClient.auth.dev(email.trim());
      await finishLogin(access_token, refresh_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally { setLoading(false); }
  }

  /**
   * Returns true for transient Firebase/network errors where an automatic
   * single retry is likely to succeed without user friction.
   */
  function isTransientFirebaseError(msg: string): boolean {
    return (
      msg.includes('network-request-failed') ||
      msg.includes('internal-error') ||
      msg.includes('timeout') ||
      msg.includes('too-many-requests') ||
      msg.includes('network')
    );
  }

  async function attemptGoogleSignIn(preIdToken?: string): Promise<{ access_token: string; refresh_token: string }> {
    if (preIdToken?.startsWith(SESSION_PREFIX)) return apiClient.auth.refresh(preIdToken.slice(SESSION_PREFIX.length));
    const idToken = preIdToken ?? (await signInWithGoogle());
    return apiClient.auth.google(idToken);
  }

  /** The phone's browser: go to Google (no pop-up), and when Google sends us back, lock the result for the app and open the app. */
  async function handleBrowserHandover() {
    if (!handover) return;
    setLoading(true); setError(null);
    try {
      sessionStorage.setItem(handoverTriedKey(handover.state), '1');
      await startGoogleRedirect(); // leaves this page for Google
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
      setLoading(false);
    }
  }

  // The phone's browser page waits for the person to press Continue (so another app cannot start a sign-in unseen); back from Google, the result goes to the app.
  useEffect(() => {
    if (!handover || !firebaseEnabled) return;
    let alive = true;
    void (async () => {
      setLoading(true);
      try {
        const idToken = await finishGoogleRedirect();
        if (!alive) return;
        if (idToken) {
          sessionStorage.removeItem(handoverTriedKey(handover.state));
          await openApp(idToken);
          return;
        }
        if (sessionStorage.getItem(handoverTriedKey(handover.state))) setError("Google sign-in did not finish. Tap Continue with Google to try again.");
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Google sign-in failed");
      }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleGoogleLogin(preIdToken?: string) {
    if (handover) return handleBrowserHandover();
    setLoading(true); setError(null);
    try {
      if (isNativeApp() && !preIdToken) {
        // the Google page opens in the phone's browser; the answer arrives in the effect below
        await startBrowserSignIn();
        return;
      }
      // First attempt
      let tokens: { access_token: string; refresh_token: string };
      try {
        tokens = await attemptGoogleSignIn(preIdToken);
      } catch (firstErr: any) {
        const msg = firstErr?.message ?? '';
        // Auto-retry once on transient Firebase/network issues
        if (isTransientFirebaseError(msg)) {
          // Brief pause before retry to let transient conditions clear
          await new Promise(r => setTimeout(r, 800));
          tokens = await attemptGoogleSignIn(preIdToken);
        } else {
          throw firstErr;
        }
      }
      await finishLogin(tokens.access_token, tokens.refresh_token);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Google sign-in failed";
      if (msg.toLowerCase().includes("not invited") || msg.toLowerCase().includes("not found"))
        setError("This Google account hasn't been invited yet. Contact your Admin.");
      else if (msg.toLowerCase().includes("domain") || msg.toLowerCase().includes("@econz"))
        setError("Sign-in is restricted to @econz.net accounts. Use your work Google account.");
      else if (msg.toLowerCase().includes("deactivated"))
        setError("Your account has been deactivated. Contact your Admin to restore access.");
      else if (msg.toLowerCase().includes("popup-closed") || msg.toLowerCase().includes("cancelled"))
        setError("Sign-in popup was closed. Click below to try again.");
      else
        setError(msg);
    } finally { setLoading(false); }
  }

  // Phone app: the browser sign-in finished and the app is back in front with the Google result.
  useEffect(() => {
    if (!isNativeApp()) return;
    const finish = () => { const token = takeHandoverToken(); if (token) void handleGoogleLogin(token); };
    finish();
    window.addEventListener(HANDOVER_EVENT, finish);
    return () => window.removeEventListener(HANDOVER_EVENT, finish);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="auth-page">
      <section className="auth-brand" aria-label="About Pulse">
        <div className="auth-rings" aria-hidden="true" />
        <div className="auth-brand-inner">
          <div className="auth-name">
            <span className="auth-mark"><PulseLogo size={44} /></span>
            <span>Pulse</span>
          </div>
          <h1 className="auth-title">Every task, hour and result in one place.</h1>
          <p className="auth-sub">Plan the work, track the time and see how the team is doing.</p>
          <ul className="auth-features">
            {FEATURES.map((f, n) => (
              <li key={f.title} style={{ animationDelay: `${0.12 + n * 0.07}s` }}>
                <span className={`auth-ico auth-ico-${f.tone}`}><f.icon className="h-5 w-5" aria-hidden="true" /></span>
                <span>
                  <strong>{f.title}</strong>
                  <span>{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <svg className="auth-beat" viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden="true">
          <path className="auth-beat-rest" d="M0 44h150l18-26 30 52 22-34h20l10-14 14 28 12-14h110l18-26 30 52 22-34h144" />
          <path className="auth-beat-draw" pathLength={100} d="M0 44h150l18-26 30 52 22-34h20l10-14 14 28 12-14h110l18-26 30 52 22-34h144" />
        </svg>
        <p className="auth-foot">Econz internal tool</p>
      </section>

      <main className="auth-side">
        <div className="neu-card login-card animate-pop-in w-full">
          <h2 className="auth-welcome">{handover ? "Sign in to the Pulse app?" : "Welcome back"}</h2>
          <p className="auth-welcome-sub">{handover ? "Only continue if you just tapped Sign in inside the Pulse app on this phone. The app then opens again, signed in." : "Sign in with your work account."}</p>

          {error && (
            <div className="mb-4 rounded-2xl px-4 py-3 text-sm animate-fade-in" style={{ background: 'var(--fill-coral)', color: 'var(--ink-coral)' }} role="alert">
              <p className="font-semibold">{error}</p>
              <button type="button" onClick={() => void (signedInHere ? continueAsMe() : handleGoogleLogin())} disabled={loading} className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-bold hover:underline disabled:opacity-50">
                <RefreshCw className="h-3.5 w-3.5" /> Try again
              </button>
            </div>
          )}

          {signedInHere && (
            <div className="mb-3 text-center">
              <button id="btn-continue-as" type="button" onClick={() => void continueAsMe()} disabled={loading} className="btn-primary flex w-full items-center justify-center gap-2 font-bold disabled:opacity-50" style={{ minHeight: '2.9rem' }}>
                {loading && <Spinner className="h-4 w-4" />} Continue as {signedInHere.full_name}
              </button>
              <p className="mt-1.5 break-all text-xs" style={{ color: 'var(--ink-3)' }}>{signedInHere.email}</p>
            </div>
          )}

          <button id="btn-google-signin" type="button" onClick={() => void handleGoogleLogin()} disabled={!firebaseEnabled || loading} className="google-btn w-full disabled:cursor-not-allowed disabled:opacity-50">
            {loading ? <Spinner className="h-4 w-4" /> : (
              <svg className="h-[1.1rem] w-[1.1rem] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
            )}
            {loading ? 'Signing in…' : signedInHere ? 'Use a different account' : isNativeApp() ? 'Sign in' : 'Continue with Google'}
          </button>

          {isNativeApp() && !loading && (
            <p className="mt-3 text-center text-xs" style={{ color: 'var(--ink-3)' }}>Already signed in to Pulse in your phone's browser? Open it there, go to Settings and tap <b>Open the app, signed in</b>.</p>
          )}

          {backLink && (
            <a href={backLink} className="btn-neu mt-3 flex w-full items-center justify-center font-bold" style={{ minHeight: '2.75rem' }}>
              Open the Pulse app
            </a>
          )}

          {!firebaseEnabled && !devLoginEnabled && (
            <p className="mt-3 text-center text-xs" style={{ color: 'var(--ink-3)' }}>Google sign-in is not set up in this build.</p>
          )}

          {/* only on a developer's own machine: a built site never shows this */}
          {devLoginEnabled && (
            <details className="mt-5 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
              <summary className="cursor-pointer text-center text-xs font-bold" style={{ color: 'var(--ink-3)' }}>Local testing only</summary>
              <form onSubmit={handleDevLogin} className="mt-3 space-y-2.5">
                <div className="login-field">
                  <Mail className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-3)' }} />
                  <input
                    id="input-dev-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@econz.net"
                    aria-label="Email"
                    className="flex-1 border-none bg-transparent text-sm outline-none"
                    style={{ boxShadow: 'none', background: 'transparent', color: 'var(--ink)' }}
                  />
                </div>
                <button id="btn-dev-signin" type="submit" disabled={loading} className="btn-neu w-full justify-center">
                  {loading && <Spinner className="h-4 w-4" />}
                  {loading ? 'Signing in…' : 'Sign in with this email'}
                </button>
              </form>
            </details>
          )}

        <p className="auth-only">Only @econz.net accounts can sign in.</p>
        </div>
      </main>
    </div>
  );
}
