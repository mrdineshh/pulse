import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { taskPath } from '../../lib/utils/taskPath';

interface Entry { id: string; title: string; parent_title?: string | null }

/** The tasks of the list the person came from, in the order that list showed them (kept by the list for this tab). */
function readOrder(): Entry[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem('pulse.tasklist.order') ?? '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** Previous / next task in the list you came from. */
export function TaskPageTools({ taskId }: { taskId: string }) {
  const navigate = useNavigate();
  const order = useMemo(readOrder, [taskId]);
  const index = order.findIndex((e) => e.id === taskId);
  const prev = index > 0 ? order[index - 1] : null;
  const next = index >= 0 && index < order.length - 1 ? order[index + 1] : null;
  const go = useCallback((e: Entry | null) => { if (e) navigate(taskPath({ id: e.id, title: e.title, parent_title: e.parent_title })); }, [navigate]);
  if (index < 0) return null;

  return (
    <div className="flex items-center gap-1.5">
      <button type="button" onClick={() => go(prev)} disabled={!prev} className="nav-icon-btn !h-8 !w-8 disabled:opacity-35" title={prev ? `Previous: ${prev.title}` : 'This is the first task of the list'} aria-label="Previous task"><ChevronLeft className="h-4 w-4" /></button>
      <button type="button" onClick={() => go(next)} disabled={!next} className="nav-icon-btn !h-8 !w-8 disabled:opacity-35" title={next ? `Next: ${next.title}` : 'This is the last task of the list'} aria-label="Next task"><ChevronRight className="h-4 w-4" /></button>
      <span className="ml-1 text-xs font-semibold tabular-nums" style={{ color: 'var(--ink-3)' }}>{index + 1} of {order.length}</span>
    </div>
  );
}
