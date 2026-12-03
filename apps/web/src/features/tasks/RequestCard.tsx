import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/ui/Avatar';
import { FirstName } from '../../components/ui/FirstName';

export interface RequestLine {
  label: string;
  value: ReactNode;
}

/** "30 Nov, 9:40 AM · waiting 2 days" */
function askedText(at: string | null | undefined): string {
  if (!at) return '';
  const when = new Date(at);
  const days = Math.floor((Date.now() - when.getTime()) / 86_400_000);
  return `Asked ${when.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}${days >= 1 ? ` · waiting ${days} day${days === 1 ? '' : 's'}` : ''}`;
}

/**
 * One request somebody has to answer, always in the same order: who is asking, what they want, which task it is about, why, what
 * saying yes will do, and the buttons.
 */
export function RequestCard({ who, askedAt, kind, tone, wants, subject, lines = [], whyLabel = 'Reason', why, effect, children }: {
  who: string;
  askedAt?: string | null;
  kind: string;
  tone: 'blue' | 'amber' | 'violet' | 'coral' | 'teal';
  wants: string;
  /** The task (or customer call) it is about. Only its name opens it. */
  subject: { label?: string; title: string; to: string; state?: unknown; parent?: string | null };
  lines?: RequestLine[];
  whyLabel?: string;
  why?: string | null;
  effect?: string;
  children: ReactNode;
}) {
  return (
    <article className="rq-card">
      <header className="rq-head">
        <Avatar name={who} size={38} />
        <div className="min-w-0 flex-1">
          <p className="rq-who"><FirstName name={who} /></p>
          <p className="rq-when">{askedText(askedAt)}</p>
        </div>
        <span className={`chip chip-${tone}`}>{kind}</span>
      </header>
      <p className="rq-wants"><span>Wants</span>{wants}</p>
      <dl className="rq-lines">
        <div>
          <dt>{subject.label ?? 'Task'}</dt>
          <dd>
            <Link to={subject.to} state={subject.state} className="font-bold hover:underline">{subject.title}</Link>
            {subject.parent && <small>Part of {subject.parent}</small>}
          </dd>
        </div>
        {lines.map((l) => (
          <div key={l.label}>
            <dt>{l.label}</dt>
            <dd>{l.value}</dd>
          </div>
        ))}
        <div>
          <dt>{whyLabel}</dt>
          <dd>{why?.trim() ? why : <span className="rq-none">Nothing written</span>}</dd>
        </div>
      </dl>
      {effect && <p className="rq-effect">If you approve, {effect}</p>}
      <div className="rq-act">{children}</div>
    </article>
  );
}
