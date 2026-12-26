import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useToastStore, type Bubble, type ToastKind } from '../lib/toast/toast-store';
import { noteWhen } from './NoteRow';

const ICON: Record<ToastKind, typeof Info> = { success: CheckCircle2, error: AlertCircle, info: Info };
/** The stack's colour for the tone a message asks for. */
const KIND: Record<string, string> = { violet: 'requests', coral: 'system', red: 'system', amber: 'system', green: 'other', teal: 'other' };

/** A message with something to open: a card on the pile in the corner. */
function PopNote({ b, i }: { b: Bubble; i: number }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const Icon = b.icon ?? ICON[b.kind];
  return (
    <article className={`popnote k-${KIND[b.tone ?? ''] ?? 'tasks'}${b.leaving ? ' leaving' : ''}`} style={{ '--i': i } as React.CSSProperties} role="status">
      <a href="#open" onClick={(e) => { e.preventDefault(); b.action!.run(); }} title={b.detail}>
        <span className="mi"><Icon className="w-[18px] h-[18px]" /></span>
        <span><small>Pulse · {b.fixed ? b.action!.label : noteWhen(b.at)}</small><b>{b.message}</b></span>
      </a>
      {!b.fixed && <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => dismiss(b.id)}>×</button>}
      {b.ms > 0 && <i className="left" aria-hidden="true" style={{ animationDuration: `${b.ms}ms` }} />}
    </article>
  );
}

function Toast({ b }: { b: Bubble }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const pause = useToastStore((s) => s.pause);
  const resume = useToastStore((s) => s.resume);
  const Icon = b.busy ? Loader2 : b.icon ?? ICON[b.kind];
  return (
    <div role={b.kind === 'error' ? 'alert' : 'status'} className={`toast is-${b.kind}${b.leaving ? ' is-leaving' : ''}`} onMouseEnter={() => pause(b.id)} onMouseLeave={() => resume(b.id)}>
      <Icon className={`w-4 h-4 shrink-0 ${b.busy ? 'animate-spin' : ''}`} />
      <span>{b.message}{b.detail && <small>{b.detail}</small>}</span>
      {!b.fixed && <button type="button" onClick={() => dismiss(b.id)} aria-label="Close" title="Close"><X className="w-3.5 h-3.5" /></button>}
    </div>
  );
}

/** Everything the app says by itself (mounted once, in Shell.tsx): short words at the bottom, things to open piled in the corner. */
export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts);
  const { pause, resume, dismiss } = useToastStore.getState();
  const pile = toasts.filter((t) => t.action).reverse();
  const words = toasts.filter((t) => !t.action);
  return (
    <>
      {words.length > 0 && <div id="toasts">{words.map((b) => <Toast key={b.id} b={b} />)}</div>}
      {pile.length > 0 && (
        <section id="popnotes" aria-label="New notifications" onMouseEnter={() => pile.forEach((b) => pause(b.id))} onMouseLeave={() => pile.forEach((b) => resume(b.id))}>
          <button type="button" className="popclear" onClick={() => pile.filter((b) => !b.fixed).forEach((b) => dismiss(b.id))}>Clear all</button>
          {pile.map((b, i) => <PopNote key={b.id} b={b} i={i} />)}
        </section>
      )}
    </>
  );
}
