import { useState } from 'react';
import { Plus, type LucideIcon } from 'lucide-react';
import { Portal } from './Portal';

export interface FabAction { label: string; icon: LucideIcon; onClick: () => void }

/** The phone's one main action, floating above the bottom bar. With several actions it opens them above itself. */
export function Fab({ actions }: { actions: FabAction[] }) {
  const [open, setOpen] = useState(false);
  if (actions.length === 0) return null;
  const single = actions.length === 1 ? actions[0] : null;
  return (
    <Portal>
      <div className="m-fab-wrap">
        {open && <button type="button" className="m-fab-scrim" aria-label="Close" onClick={() => setOpen(false)} />}
        {open && actions.map(({ label, icon: Icon, onClick }) => (
          <button key={label} type="button" className="m-fab-item" onClick={() => { setOpen(false); onClick(); }}>
            <span>{label}</span><i><Icon className="h-5 w-5" /></i>
          </button>
        ))}
        <button type="button" className={`m-fab ${open ? 'open' : ''}`} aria-label={single ? single.label : 'Create'} aria-expanded={single ? undefined : open} onClick={() => (single ? single.onClick() : setOpen((v) => !v))}>
          <Plus className="h-6 w-6" />
        </button>
      </div>
    </Portal>
  );
}
