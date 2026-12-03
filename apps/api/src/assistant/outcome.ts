/**
 * How an assistant answer went, and why. Every question is classified, and every "no" gets a reason in plain words, so an admin can tell at a
 * glance which refusals are right (no access, not Pulse business, the assistant never changes data) and which ones are gaps to fix.
 * Pure functions only: no database and no model, so the rules are easy to test and to read.
 */
export type Outcome =
  | 'answered'
  | 'declined_access'
  | 'declined_action'
  | 'off_topic'
  | 'not_found'
  | 'declined_gap'
  | 'clarify'
  | 'error'
  | 'slow';

export const OUTCOME_LABEL: Record<Outcome, string> = {
  answered: 'Answered',
  declined_access: 'Declined: no access',
  declined_action: 'Declined: it only reads',
  off_topic: 'Declined: not about Pulse',
  not_found: 'Could not find it',
  declined_gap: 'Declined, could be answered',
  clarify: 'Asked the person to explain',
  error: 'Failed',
  slow: 'Slow',
};

/** What an admin can do about each outcome: nothing (the answer was right) or look into it. */
export const OUTCOME_FIXABLE: Record<Outcome, boolean> = {
  answered: false,
  declined_access: false,
  declined_action: false,
  off_topic: false,
  not_found: true,
  declined_gap: true,
  clarify: true,
  error: true,
  slow: true,
};

export interface TraceStep {
  /** The lookup that was called. */
  name: string;
  ok: boolean;
  /** Why it did not work: the person has no access, nothing matched, the request was malformed, or it broke. */
  status?: 'denied' | 'not_found' | 'bad_request' | 'error';
  /** The short message the lookup gave (never data). */
  note?: string;
}

export interface Classified {
  outcome: Outcome;
  reason: string | null;
  flagged: boolean;
}

const REFUSAL_START = /^(i (cannot|can.t|am unable|am not able|do not have|don.t have|could not|couldn.t)|sorry|i.m sorry|unfortunately|no[,.]|there is no way)/i;
const NOT_FOUND_TEXT = /(cannot find|could not find|couldn.t find|can.t find|did not find|didn.t find|no department (called|named|matches)|nobody with that name|do not have access|don.t have access|not found)/i;
const ACCESS_TEXT = /(only (see|show|look|share|help)|you can only|outside (your|what you)|not available to you|is for (admins|managers)|for admins only|admins only|managers and heads can|as an employee|are not allowed|do not have permission|no access)/i;
const OFF_TOPIC_TEXT = /(only help with (questions about )?pulse|nothing to do with pulse|not (something|about) (i|that i)|cannot help with that|outside (of )?pulse)/i;
const ACTION_QUESTION = /\b(create|add|new|make|delete|remove|archive|mark|complete|finish|assign|reassign|change|update|edit|approve|decline|apply|request|log|set|move|reopen|submit|send|put|extend|cancel|deactivate|activate|rename|reset|give|grant|revoke|upload)\b/i;
const READ_ONLY_TEXT = /(cannot (create|add|change|update|delete|do this|do that|apply|approve|assign)|can.t (create|add|change|update|delete|do this|do that)|read-only|only read|i never change|i do not change|show you how|guide you)/i;
const CLARIFY_TEXT = /(what would you like|which (aspect|period|metric|data|one|department|team|person|task)|could you (clarify|specify)|please (specify|clarify)|did you mean|a different name|would you like me to list|tell me the (exact )?(title|name|id)|which one do you mean)/i;
const FAILED_TEXT = /(could not put an answer together|could not answer just now|too much looking up|needed more looking up|not set up on this server)/i;

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const short = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}...` : s).replace(/[.\s]+$/, '');

/** A lookup list in plain words: "team overview (no department matches 'x')". */
export function describeTrace(trace: TraceStep[], only?: (t: TraceStep) => boolean): string {
  const steps = trace.filter(only ?? (() => true));
  return steps.map((t) => `${t.name.replace(/_/g, ' ')}${t.note ? ` (${short(t.note, 110)})` : ''}`).join('; ');
}

export interface ClassifyInput {
  question: string;
  answer: string;
  trace: TraceStep[];
  durationMs: number;
  /** The model or a lookup threw and the person got the polite error message. */
  failed?: string | null;
  /** The loop used every step and had to answer with what it had. */
  outOfSteps?: boolean;
}

export function classify(i: ClassifyInput): Classified {
  const answer = i.answer.trim();
  const make = (outcome: Outcome, reason: string | null): Classified => ({ outcome, reason, flagged: OUTCOME_FIXABLE[outcome] });

  if (i.failed) return make('error', `The assistant failed to answer: ${short(i.failed, 200)}`);
  if (i.outOfSteps || FAILED_TEXT.test(answer)) {
    const broke = i.trace.filter((t) => !t.ok && t.status !== 'denied');
    return make('error', broke.length ? `It could not finish: ${describeTrace(broke)}.` : 'It used every step without reaching an answer: the question needs more lookups than one go allows.');
  }

  const denied = i.trace.filter((t) => t.status === 'denied');
  const broken = i.trace.filter((t) => !t.ok && t.status && t.status !== 'denied');
  const isNo = REFUSAL_START.test(answer) || NOT_FOUND_TEXT.test(answer) || (wordCount(answer) < 60 && (ACCESS_TEXT.test(answer) || OFF_TOPIC_TEXT.test(answer)));

  if (!isNo) {
    if (CLARIFY_TEXT.test(answer) && wordCount(answer) < 70) return make('clarify', 'It asked the person to explain instead of looking the answer up.');
    if (i.durationMs > 30_000) return make('slow', `It took ${Math.round(i.durationMs / 1000)} seconds to answer${i.trace.length ? ` after ${i.trace.length} lookup${i.trace.length === 1 ? '' : 's'}` : ''}.`);
    return make('answered', null);
  }

  // a "no": say whether it was right
  if (OFF_TOPIC_TEXT.test(answer) && i.trace.every((t) => t.name === 'answer_directly')) return make('off_topic', 'The question is not about Pulse or the person\'s work, so the assistant does not answer it.');
  if (denied.length) return make('declined_access', `The person has no access to this: ${short(denied[0].note ?? 'the app refused the lookup', 160)}${denied.length > 1 ? ` (${denied.length} lookups were refused)` : ''}.`);
  if (ACCESS_TEXT.test(answer) && !NOT_FOUND_TEXT.test(answer)) return make('declined_access', 'The assistant explained what this person may and may not see (employees see their own work, managers and heads their teams, admins everything).');
  if (ACTION_QUESTION.test(i.question) && READ_ONLY_TEXT.test(answer)) return make('declined_action', 'The assistant never changes anything. It explained how to do it and pointed to the right page.');
  if (broken.length || NOT_FOUND_TEXT.test(answer)) {
    return make('not_found', broken.length ? `A lookup found nothing or was malformed: ${describeTrace(broken)}.` : `It said it could not find it${i.trace.length ? ` after: ${describeTrace(i.trace)}` : ' without looking it up first'}.`);
  }
  return make('declined_gap', `It declined without any lookup refusing it${i.trace.length ? ` (tried: ${describeTrace(i.trace)})` : ' and without looking anything up'}. This may be something it should be able to answer.`);
}

/** The label for a lookup's own result, from the message it returned. */
export function stepStatus(message: string): TraceStep['status'] {
  if (/available|only look at your own|for managers|for admins|not available|outside your|forbidden|not allowed|no access|do not have permission|permission/i.test(message)) return 'denied';
  if (/no (department|person|people|task)|not found|matches|no such|nobody/i.test(message)) return 'not_found';
  if (/must be|invalid|required|validation|bad request|unknown|choose/i.test(message)) return 'bad_request';
  return 'error';
}
