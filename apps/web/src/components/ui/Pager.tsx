import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Previous / next through a long list. `page` counts from 0; nothing is drawn when everything fits on one. */
export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null;
  return (
    <div className="h-pager !justify-between">
      <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
      <span>{page * size + 1} to {Math.min(total, (page + 1) * size)} of {total}</span>
      <button type="button" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );
}
