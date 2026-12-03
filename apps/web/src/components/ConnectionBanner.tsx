import { useEffect } from 'react';
import { useConnectionStore } from '../lib/connection';
import { toast } from '../lib/toast/toast-store';

/**
 * Shown while Pulse cannot get an answer from its server (a restart, or a weak connection). The app keeps retrying by itself, so the
 * person is told what is happening instead of staring at a page that never fills.
 */
export function ConnectionBanner() {
  const trouble = useConnectionStore((s) => s.trouble);
  useEffect(() => {
    if (!trouble) return;
    toast.show({ id: 'connection', message: 'Reconnecting to Pulse…', detail: 'Your work is safe. This page fills in by itself.', busy: true, ms: 0, fixed: true });
    return () => toast.dismiss('connection');
  }, [trouble]);
  return null;
}
