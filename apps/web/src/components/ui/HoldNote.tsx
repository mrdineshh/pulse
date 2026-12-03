import { PauseCircle } from 'lucide-react';

/**
 * Why a task is waiting, in the person's own words. It can be a long sentence, so it is a note on its own line that wraps; it is not
 * a chip, which stays on one line and would spill over whatever is beside it.
 */
export function HoldNote({ text, title }: { text: string; title?: string }) {
  return (
    <p className="hold-note" title={title}>
      <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}
