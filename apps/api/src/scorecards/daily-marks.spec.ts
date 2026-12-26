import { marksForDay, type DayWork } from './daily-marks';

const task = (id: string, hours = 8, more: Partial<DayWork> = {}): DayWork => ({ id, hours, byHours: false, ...more });
const total = (m: Map<string, number>) => [...m.values()].reduce((a, v) => a + v, 0);

describe('marks for one working day', () => {
  it('pays 5 for one task, 7.5 for two, 11.25 for three', () => {
    expect(total(marksForDay([task('a')]))).toBeCloseTo(5);
    expect(total(marksForDay([task('a'), task('b')]))).toBeCloseTo(7.5);
    expect(total(marksForDay([task('a'), task('b'), task('c')]))).toBeCloseTo(11.25);
  });
  it('pays less for a part of a day', () => {
    expect(total(marksForDay([task('a', 4)]))).toBeCloseTo(2.5);
  });
  it('never pays more than 20 a day, and overtime comes on top of that', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => task(id));
    expect(total(marksForDay(six))).toBeCloseTo(20);
    const withOvertime = [...six.slice(0, 6).map((w) => ({ ...w, hours: 8 })), { ...six[6], hours: 0, overtimeMinutes: 240 }];
    expect(total(marksForDay(withOvertime))).toBeCloseTo(20 + 2.5);
  });
  it('pays a task counted in hours by its hours, without the 75% cut', () => {
    expect(total(marksForDay([{ id: 'a', hours: 4, byHours: true }, { id: 'b', hours: 4, byHours: true }]))).toBeCloseTo(5);
  });
  it('gives the day to the subtask and not to its main task', () => {
    const m = marksForDay([task('main', 4), task('sub', 4, { parentId: 'main' })]);
    expect(m.get('main')).toBeUndefined();
    expect(m.get('sub')).toBeCloseTo(2.5);
  });
  it('pays the main task itself on a day when no subtask was worked', () => {
    expect(marksForDay([task('main')]).get('main')).toBeCloseTo(5);
  });

  it('pays every task its own hours at 75% when others run the same day (a 7 hour task next to an 8 hour one)', () => {
    const m = marksForDay([task('a', 8), task('b', 7)]);
    expect(m.get('a')).toBeCloseTo(3.75);
    expect(m.get('b')).toBeCloseTo(3.28, 2);
  });

  it('pays a part day by the time that has passed, not by the hours of the tasks added together', () => {
    // 2 hours into the morning with three tasks running: 2/8 of 11.25 in all, shared equally
    const got = marksForDay([1, 2, 3].map((n) => ({ id: `t${n}`, hours: 2, byHours: false })));
    expect([...got.values()].reduce((a, v) => a + v, 0)).toBeCloseTo(2.81, 2);
    expect(got.get('t1')).toBeCloseTo(0.94, 2);
  });
});
