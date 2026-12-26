import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface MultiOption {
  value: string;
  label: string;
}

/**
 * A dropdown where you can tick as many choices as you like (members, priorities, stages ...). The value is a comma-separated list of the
 * chosen values ("" means nothing is chosen, which means "all"), so it fits straight into a page address and a filter request.
 */
export function MultiSelect({
  value,
  onChange,
  options,
  allLabel,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  options: MultiOption[];
  /** What is shown when nothing is ticked, such as "All members". */
  allLabel: string;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number }>({ top: 0, left: 0, width: 240, maxHeight: 360 });
  const box = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const chosen = useMemo(() => new Set(value.split(',').filter(Boolean)), [value]);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(r.width, 240);
      const below = window.innerHeight - r.bottom - 14;
      const above = r.top - 14;
      const up = below < 260 && above > below; // flip above the button when there is more room there
      setCoords({
        top: up ? undefined : r.bottom + 6,
        bottom: up ? window.innerHeight - r.top + 6 : undefined,
        left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
        width,
        maxHeight: Math.min(420, Math.max(160, up ? above : below)),
      });
    };
    place();
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const toggle = (v: string) => {
    const next = new Set(chosen);
    next.has(v) ? next.delete(v) : next.add(v);
    onChange([...next].join(','));
  };
  const shown = options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()));
  const names = options.filter((o) => chosen.has(o.value)).map((o) => o.label);
  const summary = names.length === 0 ? allLabel : names.length <= 2 ? names.join(', ') : `${names.length} selected`;

  return (
    <>
      <button
        ref={box}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="pk-trigger"
        style={style}
      >
        <span className={`min-w-0 break-words ${names.length === 0 ? 'pk-ph' : ''}`}>{summary}</span>
        <span className="flex shrink-0 items-center gap-1">
          {names.length > 0 && (
            <span role="button" aria-label="Clear" title="Clear" onClick={(e) => { e.stopPropagation(); onChange(''); }} className="pk-x">
              <X className="h-3 w-3" />
            </span>
          )}
          <ChevronDown className="pk-chev" style={{ transform: open ? 'rotate(180deg)' : undefined }} />
        </span>
      </button>
      {open && createPortal(
        <div
          ref={list}
          role="listbox"
          aria-multiselectable="true"
          className="pk-pop animate-pop-in"
          style={{ top: coords.top, bottom: coords.bottom, left: coords.left, width: coords.width, maxHeight: coords.maxHeight }}
        >
          {options.length > 6 && (
            <div className="dd-search mb-1">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" className="nsel-search w-full" />
            </div>
          )}
          <div className="pk-list" style={{ minHeight: 0 }}>
            <button type="button" onClick={() => onChange('')} className={`pk-opt ${chosen.size === 0 ? 'on' : ''}`}>
              <span className="min-w-0 break-words">{allLabel}</span>
              {chosen.size === 0 && <Check className="pk-tick" />}
            </button>
            {shown.map((o) => {
              const on = chosen.has(o.value);
              return (
                <button key={o.value} type="button" role="option" aria-selected={on} onClick={() => toggle(o.value)} className="pk-opt">
                  <span className={`pk-box ${on ? 'on' : ''}`}>{on && <Check className="h-3 w-3" />}</span>
                  <span className="min-w-0 break-words">{o.label}</span>
                </button>
              );
            })}
            {shown.length === 0 && <div className="pk-empty">Nothing matches “{query}”.</div>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
