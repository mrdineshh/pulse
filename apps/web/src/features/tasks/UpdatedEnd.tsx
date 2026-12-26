import { useState } from 'react';
import { Info } from 'lucide-react';

interface DateNote { id: string; kind: string; reason: string | null; created_at: string; days: number }

/**
 * The updated end date. Hover or click it and a small card says why the end date moved: each time the task waited On Hold or In Review (with the
 * hours of working time it took), and any end date a manager or the owner changed.
 */
export function UpdatedEnd({ value, notes }: { value: string; notes: DateNote[] }) {
  const [open, setOpen] = useState(false);
  const why = notes.filter((n) => ['hold', 'hold_absorbed', 'edited', 'self_extension', 'reopened', 'sent_back', 'reassigned'].includes(n.kind) && n.reason);
  return (
    <span className="relative inline-flex items-center gap-1" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 font-semibold cursor-help" style={{ color: 'var(--brand)', borderBottom: '1px dotted var(--brand)' }} aria-label="Why did the end date move?">
        {value}
        <Info className="h-3 w-3" />
      </button>
      {open && (
        <span className="absolute right-0 top-full z-50 mt-1.5 before:absolute before:inset-x-0 before:-top-2 before:h-2 before:content-[''] w-72 rounded-xl p-3 text-left text-[11px] font-medium leading-snug" style={{ background: 'var(--pop-bg)', border: '1px solid var(--line-strong)', boxShadow: 'var(--shadow-pop)', color: 'var(--ink-2)' }}>
          <strong className="mb-1 block text-xs" style={{ color: 'var(--ink)' }}>Why the end date moved</strong>
          {why.length === 0 ? (
            <span>Waiting time moved the end date.</span>
          ) : (
            <span className="block max-h-56 space-y-2 overflow-y-auto">
              {why.map((n) => (
                <span key={n.id} className="block">{n.reason}</span>
              ))}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
