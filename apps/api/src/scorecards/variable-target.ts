/**
 * The team score (agreed 30 Nov 2026).
 *
 *   full marks  = the average marks of the better half of the team, this period only
 *   score       = your marks ÷ full marks × 100, never above 100
 *
 * The better half's average is never above the best person's marks, so the person at the top always reaches 100, and one very strong (or
 * missing) person moves it only by their share of that half. Weekend and outside-hours bonus marks count in a person's own marks and are
 * left out of full marks, so a bonus never raises what colleagues must reach. While the period still runs, full marks also count the
 * work in progress that can still be finished inside it. A quiet period cannot hand out 100: full marks never fall below a floor.
 *
 * Departments where tasks lead (a call bonus is set) compare task marks; calls then recover a share of the points still missing, so
 * calls alone never pass the person who did the most task work. Departments with a task share (Pre-sales: 50) weigh tasks and calls the
 * same for the team: a call mark is converted by how the better half's task marks compare with its call marks. Everywhere else tasks and
 * calls add up, mark for mark.
 */

export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface PersonMeasures {
  /** Marks from tasks, including the mark for each finished task. */
  taskMarks: number;
  callMarks: number;
  /** The part of those marks that is the weekend and outside-hours bonus (left out of full marks). */
  taskBonus?: number;
  callBonus?: number;
  /** Marks of work in progress that can still be finished inside a period that is still running. */
  reachMarks?: number;
}

export interface TeamRules {
  /** bonus: tasks lead and calls recover a share of what is missing. balanced: tasks weigh `taskSharePct` of the team's total. merged: tasks and calls add up. */
  mode: 'merged' | 'bonus' | 'balanced';
  /** balanced: the part of the team's total that tasks stand for (50: tasks and calls the same). */
  taskSharePct?: number;
  /** bonus mode: the most calls can recover, as a percentage of the points still missing. */
  callBonusPct?: number;
  /** Full marks are never below this. */
  floorMarks: number;
  /** bonus mode: the call marks that recover the whole share are never below this. */
  floorCallMarks: number;
}

export interface TeamYardstick {
  fullMarks: number;
  /** bonus mode: the call marks that recover the whole share. */
  fullCallMarks: number;
  floorApplied: boolean;
  /** balanced: what one call mark counts as, in task marks. */
  callRate: number;
}

/** The average of the larger half of the values above zero (3 of 5, 2 of 4, 1 of 1); 0 when there is none. */
export function betterHalfAverage(values: number[]): number {
  const v = values.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => b - a);
  const top = v.slice(0, Math.ceil(v.length / 2));
  return top.length > 0 ? top.reduce((a, b) => a + b, 0) / top.length : 0;
}

export function teamYardstick(people: PersonMeasures[], rules: TeamRules): TeamYardstick {
  const tasks = (p: PersonMeasures) => p.taskMarks - (p.taskBonus ?? 0) + (p.reachMarks ?? 0);
  const calls = (p: PersonMeasures) => p.callMarks - (p.callBonus ?? 0);
  const halfTasks = betterHalfAverage(people.map(tasks));
  const halfCalls = betterHalfAverage(people.map(calls));
  let callRate = rules.mode === 'merged' ? 1 : 0;
  let floor = rules.floorMarks;
  if (rules.mode === 'balanced') {
    const share = clamp(rules.taskSharePct ?? 50, 1, 99);
    if (halfTasks <= 0) {
      // no task work at all: calls alone decide
      callRate = 1;
      floor = rules.floorCallMarks;
    } else {
      callRate = (Math.max(halfTasks, rules.floorMarks) / Math.max(halfCalls, rules.floorCallMarks)) * ((100 - share) / share);
      if (halfCalls > 0) floor = (rules.floorMarks * 100) / share;
    }
  }
  const own = betterHalfAverage(people.map((p) => tasks(p) + callRate * calls(p)));
  return { fullMarks: Math.max(own, floor), fullCallMarks: Math.max(halfCalls, rules.floorCallMarks), floorApplied: own < floor, callRate };
}

export interface TeamScore {
  score: number;
  /** The marks compared with full marks: task marks when tasks lead, otherwise all marks. */
  yourMarks: number;
  /** Your marks against full marks, out of 100, before any call share. */
  workScore: number;
  callFraction: number;
  /** Points calls recovered (bonus mode). */
  callBonus: number;
}

export function teamScore(p: PersonMeasures, y: TeamYardstick, rules: TeamRules): TeamScore {
  const yourMarks = p.taskMarks + y.callRate * p.callMarks;
  const workScore = clamp((100 * yourMarks) / Math.max(y.fullMarks, 1), 0, 100);
  const callFraction = y.fullCallMarks > 0 ? clamp(p.callMarks / y.fullCallMarks, 0, 1) : 0;
  const callBonus = rules.mode === 'bonus' ? (100 - workScore) * ((rules.callBonusPct ?? 0) / 100) * callFraction : 0;
  return { score: round1(clamp(workScore + callBonus, 0, 100)), yourMarks: round1(yourMarks), workScore: round1(workScore), callFraction: Math.round(callFraction * 1000) / 1000, callBonus: round1(callBonus) };
}
