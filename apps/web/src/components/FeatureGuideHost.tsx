import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiClient } from '../lib/api-client/client';
import { useSessionStore } from '../lib/auth/session-store';
import { Portal } from '../components/ui/Portal';

const listeners = new Set<() => void>();
/** Opens the window with everything Pulse can do. */
export function openFeatureGuide() {
  listeners.forEach((fn) => fn());
}

/** "Everything in Pulse": every feature in plain words, for the person's role. Opened from the menu and from Settings. */
export function FeatureGuideHost() {
  const signedIn = !!useSessionStore((s) => s.currentUser?.id);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['whats-new'], queryFn: () => apiClient.whatsNew.get(), enabled: signedIn && open, staleTime: 5 * 60_000 });
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const fn = () => setOpen(true);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  // a link such as /?whatsnew=1 (in older notices) opens the window, then the address goes back to normal
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get('whatsnew') === '1') {
      setOpen(true);
      p.delete('whatsnew');
      const rest = p.toString();
      navigate({ pathname: location.pathname, search: rest ? `?${rest}` : '' }, { replace: true });
    }
  }, [location.search]);

  if (!open) return null;
  const close = () => setOpen(false);
  return (
    <Portal><div className="fixed inset-0 z-[10000] flex items-center justify-center p-4" style={{ background: 'rgba(15,23,42,0.45)' }} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} role="dialog" aria-modal="true" aria-label="Everything in Pulse">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start gap-3 p-6 pb-3">
          <span className="icon-box shrink-0"><Sparkles className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-extrabold" style={{ color: 'var(--text-primary)' }}>Everything in Pulse</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Every feature, in simple words.</p>
          </div>
          <button type="button" onClick={close} className="nav-icon-btn !w-8 !h-8 shrink-0" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-5 overflow-y-auto px-6 pb-2">
          {!data && <p className="py-6 text-center text-sm font-semibold" style={{ color: 'var(--ink-3)' }}>Loading…</p>}
          {(data?.features ?? []).map((g) => (
            <section key={g.title}>
              <p className="mb-2 text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{g.title}</p>
              <ul className="space-y-2">
                {g.items.map((it, i) => (
                  <li key={i} className="rounded-2xl px-4 py-3" style={{ background: 'var(--neu-card)' }}>
                    <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{it.title}{it.audience === 'managers' && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--t-blue)' }}>For managers</span>}</p>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>{it.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="flex justify-end p-5 pt-3"><button type="button" className="btn-primary !text-sm" onClick={close}>Got it</button></div>
      </div>
    </div></Portal>
  );
}
