import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessionStore } from '../lib/auth/session-store';
import { markNativeApp, isNativeApp } from '../lib/native/platform';
import { registerForPush, startNativeShell } from '../lib/native/nativeApp';

/** Connects the web app to the phone app around it (back button, links, alerts). Draws nothing, and does nothing in a browser. */
export function NativeBridge() {
  const navigate = useNavigate();
  const userId = useSessionStore((s) => s.currentUser?.id);

  useEffect(() => {
    if (!isNativeApp()) return;
    markNativeApp();
    return startNativeShell((to) => navigate(to), () => navigate(-1));
  }, [navigate]);

  // alerts are switched on after sign-in (and again on each later start, which just refreshes this phone's registration)
  useEffect(() => {
    if (isNativeApp() && userId) void registerForPush((to) => navigate(to));
  }, [userId, navigate]);

  return null;
}
