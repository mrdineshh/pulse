import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Portal } from './Portal';

export interface PickOption {
  value: string;
  label: string;
  /** A small second line under the label. */
  hint?: string;
  /** Shown but not choosable. */
  disabled?: boolean;
}

/**
 * A small menu that opens under any button, drawn in the overlay layer (so a table or card never clips it). Used to change one thing about a
 * row (its status, priority or owner) without opening the whole page. The trigger is whatever is given as children.
 */
export function PickMenu({ options, value, onPick, disabled, title, children, heading, align = 'left' }: {
  options: PickOption[];
  value?: string | null;
  onPick: (value: string) => void;
  disabled?: boolean;
  title?: string;
  heading?: string;
  align?: 'left' | 'right';
  children: React.ReactNode;
}) {
  const btn = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean; room: number } | null>(null);
  const [filter, setFilter] = useState('');

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const menuH = Math.min(320, 44 + options.length * 36);
    const below = window.innerHeight - r.bottom - 18;
    const above = r.top - 18;
    const up = below < menuH && above > below;
    const w = 240;
    const left = align === 'right' ? Math.max(8, r.right - w) : Math.min(r.left, window.innerWidth - w - 8);
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left, up, room: Math.max(140, up ? above : below) }); // the list scrolls inside the room it has
  }, [open, options.length, align]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    // the page area scrolls by itself: close when it does, so the menu never floats away from its button
    document.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('resize', close); document.removeEventListener('scroll', close, true); };
  }, [open]);

  const shown = filter.trim() ? options.filter((o) => o.label.toLowerCase().includes(filter.trim().toLowerCase())) : options;

  return (
    <>
      <button
        ref={btn}
        type="button"
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFilter(''); setOpen((v) => !v); }}
        className="inline-flex max-w-full items-center rounded-full text-left transition-shadow hover:shadow-[0_0_0_2px_var(--brand-line)] disabled:cursor-default disabled:hover:shadow-none"
      >
        {children}
      </button>
      {open && pos && (
        <Portal>
          <div className="fixed inset-0 z-[80]" onClick={() => setOpen(false)} />
          <div
            role="listbox"
            className="fixed z-[81] w-60 overflow-hidden rounded-2xl animate-pop-in"
            style={{ top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, left: pos.left, background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-2)' }}
          >
            {heading && <p className="px-3 pt-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>{heading}</p>}
            {options.length > 8 && (
              <div className="px-2 pt-2">
                <input autoFocus value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search…" className="neu-input !min-h-0 !py-1.5 text-sm" aria-label="Search the list" />
              </div>
            )}
            <ul className="overflow-y-auto overflow-x-hidden p-1.5" style={{ maxHeight: Math.min(420, pos.room - 60) }}>
              {shown.length === 0 && <li className="px-3 py-2 text-xs" style={{ color: 'var(--ink-3)' }}>Nothing found</li>}
              {shown.map((o) => (
                <li key={o.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={o.value === value}
                    disabled={o.disabled}
                    onClick={() => { setOpen(false); if (o.value !== value) onPick(o.value); }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-[var(--surface-2)] disabled:opacity-40"
                    style={{ color: 'var(--ink)' }}
                  >
                    <span className="min-w-0 flex-1 min-w-0 break-words">{o.label}{o.hint && <span className="block text-[11px] font-normal" style={{ color: 'var(--ink-3)' }}>{o.hint}</span>}</span>
                    {o.value === value && <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--brand)' }} />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Portal>
      )}
    </>
  );
}
