import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, SlidersHorizontal, X } from 'lucide-react';
import type { SortState } from '../SortableTable';

type SortOption = { key: string; label: string };

const MARGIN = 12;
const PANEL_WIDTH = 352;

/**
 * One "Filters" button for every list/table: a popover holding all filter fields (children) and, optionally, the sort choices, and (when
 * anything is filtered) one "Clear all" button beside it. The panel is drawn in a layer of its own, placed under the button and always kept
 * inside the window, so it is never cut off by a side menu or the edge of the page, whichever way the filter row wraps. Dropdowns inside it
 * render in a portal too, so clicks on a [role="listbox"] (or anything marked data-keep-open) never close the panel.
 */
export function FilterMenu({
  activeCount = 0,
  onReset,
  sort,
  sortOptions,
  children,
}: {
  activeCount?: number;
  onReset?: () => void;
  sort?: SortState;
  sortOptions?: SortOption[];
  children?: React.ReactNode;
  /** Kept so existing pages still compile: the panel now places itself. */
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const measured = useRef(0);

  /**
   * Under the button when the panel fits there, above it when there is more room above, and in both cases never taller than the room
   * it was given (the panel scrolls inside itself), so no part of the filters can sit outside the window, wherever the button is.
   */
  const place = useCallback(() => {
    const b = buttonRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(PANEL_WIDTH, vw - MARGIN * 2);
    // start under the left edge of the button, then slide left only as far as needed to stay inside the window
    const left = Math.max(MARGIN, Math.min(r.left, vw - width - MARGIN));
    const need = Math.min(panelRef.current?.scrollHeight ?? 440, vh - MARGIN * 2);
    const below = vh - r.bottom - 8 - MARGIN;
    const above = r.top - 8 - MARGIN;
    if (below >= need || below >= above) {
      const top = Math.max(MARGIN, Math.min(r.bottom + 8, vh - MARGIN - Math.min(need, Math.max(below, 160))));
      setPos({ top, left, width, maxHeight: Math.max(160, vh - top - MARGIN) });
    } else {
      const room = Math.max(160, above);
      setPos({ bottom: Math.max(MARGIN, vh - r.top + 8), left, width, maxHeight: Math.min(room, vh - MARGIN * 2) });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) { measured.current = 0; return; }
    place();
  }, [open, place]);

  // once the panel is on screen its real height is known: place it again with that, whenever its content changes size
  useLayoutEffect(() => {
    if (!open) return;
    const h = panelRef.current?.scrollHeight ?? 0;
    if (h && Math.abs(h - measured.current) > 2) { measured.current = h; place(); }
  });

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      const t = e.target as HTMLElement | null;
      if (!t) return;
      if (wrapRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      if (t.closest('[role="listbox"], [data-keep-open]')) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    // the page scrolling under the button moves the panel with it; the panel's own scrolling (or a dropdown's) must not
    function onScroll(e: Event) {
      const t = e.target as Node | null;
      if (t && t instanceof Node && panelRef.current?.contains(t)) return;
      if (t instanceof Element && t.closest('[role="listbox"], [data-keep-open]')) return;
      place();
    }
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, place]);

  const badge = activeCount;

  return (
    // fm-wrap: on a phone this sits beside the search box; data-sortbar: the sort is chosen in here, so a table's own "Sort by" chips step aside
    <div ref={wrapRef} className="fm-wrap relative inline-flex items-center gap-2" data-sortbar={sort && sortOptions ? '' : undefined}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Filters"
        className={`fm-btn btn-neu !py-2 !px-4 gap-2 ${open || badge > 0 ? '!text-[color:var(--brand)]' : ''}`}
      >
        <SlidersHorizontal className="h-4 w-4" />
        <span className="fm-word">Filters</span>
        {badge > 0 && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white" style={{ background: 'var(--brand)' }}>
            {badge}
          </span>
        )}
      </button>

      {/* The one way to clear: shown whenever anything is filtered or searched, so a filter left on is never a surprise */}
      {onReset && badge > 0 && (
        <button type="button" onClick={onReset} className="fm-clear btn-ghost !py-2 !px-3 gap-1.5 text-xs font-bold" title="Clear every filter and search on this page" aria-label="Clear all filters">
          <X className="h-3.5 w-3.5" /> <span>Clear all</span>
        </button>
      )}

      {open && pos &&
        createPortal(
          <div
            ref={panelRef}
            className="pk-pop fm-panel animate-pop-in"
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
            role="dialog"
            aria-label="Filters"
          >
            <div className="fm-head">
              <span>Filters</span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="cal-nav">
                <X className="h-4 w-4" />
              </button>
            </div>

            {children && <div className="fm-fields">{children}</div>}

            {sort && sortOptions && (
              <div className="fm-sort">
                <p className="section-label">Sort by</p>
                <div className="flex flex-wrap gap-1.5">
                  {sortOptions.map((o) => {
                    const active = sort.key === o.key;
                    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
                    return (
                      <button key={o.key} type="button" onClick={() => sort.toggle(o.key)} className={`pill !py-1 !px-3 !text-xs ${active ? 'active' : ''}`} aria-pressed={active}>
                        {o.label}
                        <Icon className="h-3 w-3 opacity-80" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** A labelled field inside the Filters panel. */
export function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="section-label">{label}</label>
      {children}
    </div>
  );
}
