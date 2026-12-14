import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useIsMobile } from '../lib/useIsMobile';

export interface NeuSelectOption {
  value: string;
  label: string;
}

interface NeuSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: NeuSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** If true the select renders as a small/compact variant */
  compact?: boolean;
}

/**
 * Custom neumorphic dropdown — replaces native <select> so the options popup
 * also matches the app's visual language. Keyboard-navigable (arrow keys, Enter, Esc) and
 * every list has a search box that filters the options as you type.
 * Renders options via createPortal to document.body to avoid stacking context & overflow issues.
 */
export function NeuSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  style,
  compact = false,
}: NeuSelectProps) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    minWidth: number;
    maxHeight: number;
    openUpwards: boolean;
  }>({
    left: 0,
    width: 0,
    minWidth: 176,
    maxHeight: 224,
    openUpwards: false,
  });

  const selectedLabel = options.find((o) => o.value === value)?.label;
  const q = query.trim().toLowerCase();
  const visible = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;

  const updatePosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const width = rect.width;
    const minWidth = Math.max(width, 176);
    let left = rect.left;
    if (left + minWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - minWidth - 12);
    }

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const estimatedHeight = Math.min(264, Math.max(100, options.length * 36 + 56));
    const openUpwards = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    const maxHeight = openUpwards
      ? Math.min(264, Math.max(120, spaceAbove - 16))
      : Math.min(264, Math.max(120, spaceBelow - 16));

    setCoords({
      top: openUpwards ? undefined : Math.round(rect.bottom + 4),
      bottom: openUpwards ? Math.round(window.innerHeight - rect.top + 4) : undefined,
      left: Math.round(left),
      width: Math.round(width),
      minWidth: Math.round(minWidth),
      maxHeight: Math.round(maxHeight),
      openUpwards,
    });
  }, [options.length]);

  function toggleOpen() {
    if (disabled) return;
    if (!open) {
      updatePosition();
      setQuery('');
      setCursor(-1);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }

  // On a phone a short list needs no search box, and the box never takes the focus by itself (that would push the keyboard up over the
  // list the person just opened); they can still tap it on a long list. On a computer the box is always there and ready to type in.
  const phone = useIsMobile();
  const showSearch = !phone || options.length > 8;

  // Focus the search box as soon as the list opens.
  useEffect(() => {
    if (open && !phone) searchRef.current?.focus();
  }, [open, phone]);

  // Close on outside click or reposition on scroll/resize
  useEffect(() => {
    if (!open) return;
    updatePosition();

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        listRef.current &&
        !listRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }

    function handleScrollOrResize() {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      updatePosition();
    }

    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handleMouseDown);

    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [open, updatePosition]);

  // Keep cursor scrolled into view
  useEffect(() => {
    if (open && cursor >= 0 && listRef.current) {
      const activeEl = listRef.current.querySelectorAll('[role="option"]')[cursor] as HTMLElement | undefined;
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  }, [cursor, open]);

  // Keyboard navigation
  function handleKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    const typing = e.target instanceof HTMLInputElement; // the search box: let the space bar through
    if (e.key === 'Enter' || (e.key === ' ' && !typing)) {
      e.preventDefault();
      if (open && cursor >= 0 && visible[cursor]) {
        onChange(visible[cursor].value);
        setOpen(false);
      } else if (open && typing && visible.length === 1) {
        onChange(visible[0].value);
        setOpen(false);
      } else if (!typing || !open) {
        toggleOpen();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) toggleOpen();
      setCursor((c) => Math.min(c + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    }
  }

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex flex-col ${className}`}
      style={style}
      onKeyDown={handleKeyDown}
      tabIndex={disabled ? -1 : 0}
      role="combobox"
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-disabled={disabled}
    >
      {/* Trigger */}
      <button
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        aria-expanded={open}
        className={`pk-trigger ${compact ? 'compact' : ''}`}
      >
        <span className={`min-w-0 break-words ${selectedLabel ? '' : 'pk-ph'}`}>{selectedLabel ?? placeholder}</span>
        <ChevronDown className="pk-chev shrink-0" style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }} />
      </button>

      {/* Dropdown list rendered via portal directly to document.body */}
      {open &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            className="pk-pop animate-pop-in"
            style={{
              left: `${coords.left}px`,
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              width: `${coords.width}px`,
              minWidth: `${coords.minWidth}px`,
              maxHeight: `${coords.maxHeight}px`,
            }}
          >
            {showSearch && <div className="dd-search mb-1" onMouseDown={(e) => e.stopPropagation()}>
              <Search style={{ width: '0.85rem', height: '0.85rem', flexShrink: 0 }} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
                placeholder="Search…"
                aria-label="Search options"
                className="nsel-search w-full"
              />
            </div>}
            <div className="pk-list" style={{ maxHeight: `${Math.max(80, coords.maxHeight - 64)}px` }}>
              {visible.length === 0 && <div className="pk-empty">No matches</div>}
              {visible.map((opt, i) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(opt.value);
                      setOpen(false);
                      setCursor(-1);
                    }}
                    onMouseEnter={() => setCursor(i)}
                    className={`pk-opt ${isSelected ? 'on' : ''} ${i === cursor ? 'cursor' : ''}`}
                  >
                    <span className="min-w-0 break-words">{opt.label}</span>
                    {isSelected && <Check className="pk-tick" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
