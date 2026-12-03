import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useToastStore, type Bubble, type ToastKind } from '../lib/toast/toast-store';

const LOOK: Record<ToastKind, { tone: string; Icon: typeof Info }> = {
  success: { tone: 'green', Icon: CheckCircle2 },
  error: { tone: 'coral', Icon: AlertCircle },
  info: { tone: 'blue', Icon: Info },
};

function BubbleCard({ b }: { b: Bubble }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const pause = useToastStore((s) => s.pause);
  const resume = useToastStore((s) => s.resume);
  const tone = b.tone ?? LOOK[b.kind].tone;
  const Icon = b.busy ? Loader2 : b.icon ?? LOOK[b.kind].Icon;
  return (
    <div
      role={b.kind === 'error' ? 'alert' : 'status'}
      className={`bubble tone-${tone} ${b.detail || b.action ? 'is-tall' : ''} ${b.leaving ? 'is-leaving' : ''}`}
      onMouseEnter={() => pause(b.id)}
      onMouseLeave={() => resume(b.id)}
    >
      <span className="bubble-ico"><Icon className={`w-4 h-4 ${b.busy ? 'animate-spin' : ''}`} /></span>
      <div className="bubble-text">
        <p className="bubble-title">{b.message}</p>
        {b.detail && <p className="bubble-detail">{b.detail}</p>}
        {b.action && (
          <button type="button" className="bubble-act" onClick={b.action.run}>{b.action.label}</button>
        )}
      </div>
      {!b.fixed && (
        <button type="button" className="bubble-close" onClick={() => dismiss(b.id)} aria-label="Close" title="Close">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/** The one stack of message bubbles, in the bottom right corner (mounted once, in Shell.tsx). */
export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="bubbles">
      {toasts.map((b) => <BubbleCard key={b.id} b={b} />)}
    </div>
  );
}
