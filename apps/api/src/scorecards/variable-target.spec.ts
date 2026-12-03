import { betterHalfAverage, teamScore, teamYardstick, type PersonMeasures, type TeamRules } from './variable-target';

const person = (taskMarks: number, callMarks = 0, extra: Partial<PersonMeasures> = {}): PersonMeasures => ({ taskMarks, callMarks, ...extra });
const merged: TeamRules = { mode: 'merged', floorMarks: 10, floorCallMarks: 20 };
const tech: TeamRules = { mode: 'bonus', callBonusPct: 10, floorMarks: 10, floorCallMarks: 20 };
const scores = (team: PersonMeasures[], rules: TeamRules = merged) => {
  const y = teamYardstick(team, rules);
  return team.map((p) => teamScore(p, y, rules).score);
};

describe('full marks are the average of the better half of the team', () => {
  it('takes 3 of 5, 2 of 4 and 1 of 1, ignoring people with nothing', () => {
    expect(betterHalfAverage([100, 90, 80, 20, 10])).toBe(90);
    expect(betterHalfAverage([100, 80, 20, 10])).toBe(90);
    expect(betterHalfAverage([40, 0, 0])).toBe(40);
    expect(betterHalfAverage([0, 0])).toBe(0);
  });

  it('always gives the person at the top 100, and others their share', () => {
    expect(scores([person(120), person(90), person(75), person(40), person(20)])).toEqual([100, 94.7, 78.9, 42.1, 21.1]);
  });

  it('is marks against marks: past full marks is still 100', () => {
    const y = teamYardstick([person(180), person(170), person(150)], merged);
    expect(y.fullMarks).toBe(175);
    expect(teamScore(person(190), y, merged).score).toBe(100);
  });

  it('one person doing much more moves colleagues only a little', () => {
    const before = scores([person(100), person(90), person(80), person(60), person(40)]);
    const after = scores([person(125), person(90), person(80), person(60), person(40)]);
    expect(before[3] - after[3]).toBeLessThan(6);
  });

  it('doing more never lowers your own score', () => {
    for (const mine of [10, 50, 90, 100, 140]) {
      const a = scores([person(100), person(80), person(mine)])[2];
      const b = scores([person(100), person(80), person(mine + 25)])[2];
      expect(b).toBeGreaterThanOrEqual(a);
    }
  });

  it('a bonus counts for the person and never raises full marks', () => {
    const plain = teamYardstick([person(100), person(90)], merged);
    const withBonus = teamYardstick([person(110, 0, { taskBonus: 10 }), person(90)], merged);
    expect(withBonus.fullMarks).toBe(plain.fullMarks);
  });

  it('counts work that can still be finished while the period runs', () => {
    const y = teamYardstick([person(20, 0, { reachMarks: 80 }), person(30, 0, { reachMarks: 50 })], merged);
    expect(y.fullMarks).toBe(100);
    expect(teamScore(person(20), y, merged).score).toBe(20);
  });

  it('a quiet period cannot hand out 100', () => {
    const y = teamYardstick([person(2), person(1)], merged);
    expect(y.floorApplied).toBe(true);
    expect(teamScore(person(2), y, merged).score).toBe(20);
  });
});

describe('where tasks lead', () => {
  it('calls recover at most a tenth of what is missing, so they never pass the top task person', () => {
    const [top, caller] = scores([person(100, 0), person(50, 500)], tech);
    expect(top).toBe(100);
    expect(caller).toBe(55);
  });
});

describe('where tasks and calls add up', () => {
  it('a mark from a call weighs what a mark from a task weighs', () => {
    const [byTasks, byCalls] = scores([person(80, 20), person(20, 80)]);
    expect(byTasks).toBe(byCalls);
  });
});

describe('where tasks and calls weigh the same for the team', () => {
  const equal: TeamRules = { mode: 'balanced', taskSharePct: 50, floorMarks: 10, floorCallMarks: 20 };
  it('the best at tasks and the best at calls stand level, whatever the number of call marks', () => {
    const team = [person(40, 0), person(0, 200), person(20, 100)];
    const y = teamYardstick(team, equal);
    const [byTasks, byCalls, both] = team.map((p) => teamScore(p, y, equal).score);
    expect(byTasks).toBe(byCalls);
    expect(both).toBe(byTasks);
  });
  it('converts a call mark by the better half of each', () => {
    // better halves: tasks (60 + 40) / 2 = 50, calls (200 + 100) / 2 = 150
    expect(teamYardstick([person(60, 200), person(40, 100), person(10, 10)], equal).callRate).toBeCloseTo(1 / 3, 5);
  });
  it('lets tasks alone, or calls alone, decide when there is nothing of the other', () => {
    expect(scores([person(50), person(25)], equal)).toEqual([100, 50]);
    expect(scores([person(0, 100), person(0, 50)], equal)).toEqual([100, 50]);
  });
});
