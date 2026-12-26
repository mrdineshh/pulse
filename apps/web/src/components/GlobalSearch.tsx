import { taskPath } from '../lib/utils/taskPath';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { apiClient } from '../lib/api-client/client';

interface SearchResult {
  id: string;
  title: string;
  status?: { label: string; color: string | null };
  department?: { name: string };
  parent_task?: { id: string; title: string; is_group?: boolean } | null;
}

/**
 * Global search — always visible search bar in the header with neumorphic styling,
 * responsive text cursor, clear button, and floating results dropdown.
 */
export function GlobalSearch({ autoFocus = false, onDone }: { autoFocus?: boolean; onDone?: () => void } = {}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigate = useNavigate();

  // on a phone the search row opens when its button is tapped: the keyboard should open with it
  useEffect(() => { if (autoFocus) inputRef.current?.focus(); }, [autoFocus]);

  // ⌘K / Ctrl+K focuses search
  useEffect(() => {
    function onKeydown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
        inputRef.current?.blur();
        onDone?.();
      }
    }
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [onDone]);

  // Close dropdown on outside click
  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setQuery(val);
    setCursor(-1);
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!val.trim()) {
      setResults([]);
      setOpen(false);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await apiClient.tasks.list({ q: val.trim(), limit: '8', include_subtasks: 'true' } as any);
        const items = Array.isArray(data) ? data : (data?.items ?? []);
        setResults(items as SearchResult[]);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open || !results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter' && cursor >= 0) {
      e.preventDefault();
      pick(results[cursor].id);
    }
  }

  function pick(id: string) {
    const hit = results.find((r) => r.id === id) as { id: string; title?: string } | undefined;
    if (id) navigate(hit?.title ? taskPath(hit) : `/tasks/${id}`, { state: { taskId: id } });
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
    onDone?.();
  }

  function clearSearch() {
    setQuery('');
    setOpen(false);
    setResults([]);
    inputRef.current?.focus();
  }

  return (
    <div ref={containerRef} className="relative flex items-center">
      {/* Search pill */}
      <div
        className="top-search flex items-center gap-2.5 !pl-4 !pr-2.5 py-2 rounded-full transition-all"
        style={{ width: '17rem', minWidth: '13rem', cursor: 'text' }}
        onClick={() => inputRef.current?.focus()}
      >
        <Search className="w-4 h-4 shrink-0 pointer-events-none" style={{ color: 'var(--text-faint)' }} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => { if (query.trim() && results.length > 0) setOpen(true); }}
          placeholder="Search tasks…"
          aria-label="Search tasks"
          className="flex-1 min-w-0 text-sm font-medium"
          style={{ color: 'var(--text-primary)', caretColor: 'var(--brand)', padding: '1px 0', background: 'transparent', backgroundColor: 'transparent', border: 'none', outline: 'none', boxShadow: 'none', borderRadius: 0 }}
        />
        {query ? (
          <button type="button" onClick={(e) => { e.stopPropagation(); clearSearch(); }} className="p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0" title="Clear search">
            <X className="w-3.5 h-3.5" style={{ color: 'var(--text-faint)' }} />
          </button>
        ) : (
          <kbd className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 pointer-events-none select-none" style={{ background: 'var(--neu-bg)', color: 'var(--text-faint)', border: '1px solid var(--line)' }}>
            Ctrl K
          </kbd>
        )}
      </div>

      {/* Results dropdown */}
      {open && (
        <div
          className="absolute top-full right-0 z-50 mt-2 overflow-hidden rounded-2xl animate-pop-in"
          style={{ width: '24rem', maxWidth: 'calc(100vw - 2rem)', maxHeight: 'calc(100dvh - 6rem)', overflowY: 'auto', background: 'var(--pop-bg)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-pop)' }}
        >
          {loading && (
            <p className="px-4 py-3 text-sm" style={{ color: 'var(--text-faint)' }}>Searching…</p>
          )}
          {!loading && results.length === 0 && query && (
            <p className="px-4 py-3 text-sm" style={{ color: 'var(--text-faint)' }}>No tasks found for "{query}".</p>
          )}
          {!loading && results.map((r, i) => (
            <button
              key={r.id}
              onClick={() => pick(r.id)}
              className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm transition-colors"
              style={{
                background: i === cursor ? 'var(--brand-soft)' : 'transparent',
                color: i === cursor ? 'var(--brand)' : 'var(--text-muted)',
                borderBottom: i < results.length - 1 ? '1px solid var(--line)' : 'none',
              }}
              onMouseEnter={() => setCursor(i)}
            >
              <div className="flex-1 min-w-0">
                <p className="font-medium leading-snug break-words">{r.title}</p>
                {r.parent_task && !r.parent_task.is_group && (
                  <p className="text-xs mt-0.5 font-semibold" style={{ color: 'var(--t-blue)' }}>Part of {r.parent_task.title}</p>
                )}
                {r.department && (
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-faint)' }}>{r.department.name}</p>
                )}
              </div>
              {r.status && (
                <span
                  className="mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                  style={{ background: `color-mix(in srgb, ${r.status.color ?? '#94a3b8'} 16%, var(--surface))`, color: 'var(--text-primary)' }}
                >
                  {r.status.label}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
