import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Portal } from '../../components/ui/Portal';

/**
 * The one pop-up of the app for things that need a person's attention or an answer: a title, a short line under it, the content, and a close
 * button. It replaces the coloured boxes that used to sit in the middle of a page. Esc or a click outside closes it.
 */
export function Popup({ title, subtitle, icon, onClose, children, xl = false, sticky = false }: { title: string; subtitle?: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; xl?: boolean; /** a long form: only the close button shuts it, so a stray click or Esc never throws the typing away */ sticky?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sticky) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, sticky]);
  return (
    <Portal><div className="fixed inset-0 z-[9000] flex items-center justify-center p-4" style={{ background: 'rgba(15,23,42,0.45)' }} onMouseDown={(e) => { if (e.target === e.currentTarget && !sticky) onClose(); }} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl animate-pop-in ${xl ? 'max-w-4xl' : 'max-w-[680px]'}`} style={{ background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}>
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          {icon && <span className="icon-box shrink-0">{icon}</span>}
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-extrabold leading-tight" style={{ color: 'var(--text-primary)' }}>{title}</h2>
            {subtitle && <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn-ghost !min-h-0 !p-1.5 shrink-0" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 space-y-3">{children}</div>
      </div>
    </div></Portal>
  );
}

/** A small button that stands where a box used to be: it says what needs attention and opens the pop-up. */
export function AttentionChip({ label, tone = 'blue', icon, count, onClick }: { label: string; tone?: 'blue' | 'amber' | 'coral' | 'green' | 'violet'; icon?: ReactNode; count?: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`chip chip-${tone} !px-3 !py-1.5 !text-xs !font-bold inline-flex items-center gap-1.5 cursor-pointer`} style={{ border: `1px solid var(--${tone === 'blue' ? 'brand' : tone}-line, var(--line))` }}>
      {icon}
      {label}
      {count ? <span className="rounded-full px-1.5 text-[10px] font-extrabold" style={{ background: 'var(--surface)', color: 'var(--ink)' }}>{count}</span> : null}
    </button>
  );
}
