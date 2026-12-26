/** The stage names, words and short formats of the design (the colour of each comes from the `s-<stage>` class). */
export type Stage = 'todo' | 'in_progress' | 'in_review' | 'on_hold' | 'blocked' | 'done' | 'cancelled';

export const stageOf = (status: any): Stage =>
  status?.is_review_status ? 'in_review' : status?.requires_hold_reason ? 'on_hold' : status?.category === 'done' ? 'done'
    : status?.category === 'cancelled' ? 'cancelled' : status?.key === 'blocked' ? 'blocked' : status?.category === 'in_progress' ? 'in_progress' : 'todo';

export const stageLabel: Record<Stage, string> = { todo: 'To do', in_progress: 'In progress', in_review: 'In review', on_hold: 'On hold', blocked: 'Blocked', done: 'Completed', cancelled: 'Cancelled' };

/** "23 Dec": due dates are stored as midnight UTC. */
export const shortDay = (d: string) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

export const shortHours = (mins: number) => `${Math.round((mins ?? 0) / 6) / 10} h`;
