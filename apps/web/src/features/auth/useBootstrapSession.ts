import { useCallback, useEffect, useState } from 'react';
import { useSessionStore } from '../../lib/auth/session-store';
import { apiClient } from '../../lib/api-client/client';
import { subscribeWebPush } from '../../lib/notifications/webPush';

/**
 * On app load, if a refresh token is stored, silently exchange it for a fresh access
 * token and load /me — restores the session across page reloads without a full re-login.
 * Sets `bootstrapped = true` in the session store when complete (success or failure),
 * so RequireAuth can safely gate protected routes without a premature /login redirect.
 */
export function useBootstrapSession() {
  const { refreshToken, accessToken, setTokens, setCurrentUser, setBootstrapped, clear } = useSessionStore();
  // true when the server could not be reached at all (the person is still signed in: they get a try-again screen, not a login page)
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setFailed(false); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!refreshToken) {
        setBootstrapped();
        return;
      }
      // Stay signed in until the person logs out: retry through network blips and server restarts,
      // and only clear the stored session when the server explicitly rejects the refresh token.
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      let rejected = false;
      try {
        if (!accessToken) {
          const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
          let body: { access_token: string; refresh_token: string } | null = null;
          for (let tryNo = 0; tryNo < 5 && !body; tryNo++) {
            try {
              const res = await fetch(`${apiBase}/api/v1/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: refreshToken }),
                // each try is limited, so a server that never answers cannot hold the app on a blank screen
                signal: AbortSignal.timeout(12_000),
              });
              if (res.ok) body = await res.json();
              else if (res.status === 400 || res.status === 401 || res.status === 403) {
                rejected = true;
                break;
              }
            } catch {
              /* offline or restarting — retry */
            }
            if (!body) await sleep(Math.min(1000 * 2 ** tryNo, 4000));
            if (cancelled) return;
          }
          if (!body) throw new Error(rejected ? 'refresh rejected' : 'server unreachable');
          if (cancelled) return;
          setTokens(body.access_token, body.refresh_token);
        }
        const me = await apiClient.me.get();
        if (!cancelled) {
          setCurrentUser(me as never);
          // Non-blocking — push setup and desktop notification permission must never delay the app or throw.
          void subscribeWebPush();
        }

      } catch {
        // Keep the stored token on a transient failure so the next load signs straight back in.
        if (!cancelled && rejected) clear();
        else if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setBootstrapped();
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return { failed, retry };
}
