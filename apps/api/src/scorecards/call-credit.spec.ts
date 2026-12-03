import { callReferenceMinutes, scoreCalls } from './call-credit';

// (each call is with its own customer unless a test says otherwise)
const call = (id: string, minutes: number, extra: Partial<{ person: string; day: string; outside: boolean; customer: string }> = {}) => ({ id, person: 'p1', day: '2026-11-18', minutes, outside: false, customer: id, ...extra });

describe('a typical call here', () => {
  it('is the department median, kept between 15 and 60 minutes, and 30 when there is too little to go by', () => {
    expect(callReferenceMinutes(40, 45)).toBe(45);
    expect(callReferenceMinutes(40, 8)).toBe(15);
    expect(callReferenceMinutes(40, 200)).toBe(60);
    expect(callReferenceMinutes(9, 45)).toBe(30);
    expect(callReferenceMinutes(0, null)).toBe(30);
  });
});

describe('half for the customer, half for the length', () => {
  it('a typical call earns the department points; a longer one more, a shorter one less', () => {
    const r = scoreCalls([call('a', 30), call('b', 60), call('c', 15)], 5, 30);
    expect(r.map((x) => x.marks)).toEqual([5, 7.5, 3.75]);
  });

  it('counts minutes half after the first hour with that customer', () => {
    expect(scoreCalls([call('a', 120)], 5, 30)[0].marks).toBe(10);
  });

  it('a 2-minute call earns very little', () => {
    const [short, long] = scoreCalls([call('short', 2), call('long', 60)], 5, 30);
    expect(short.marks).toBe(0.5);
    expect(short.marks).toBeLessThan(long.marks / 10);
  });

  it('splitting one customer into short calls earns exactly what one call earns', () => {
    const split = scoreCalls([call('a', 10, { customer: 'Acme Ltd' }), call('b', 10, { customer: 'acme  ltd.' }), call('c', 10, { customer: 'ACME LTD' })], 5, 30);
    expect(split.reduce((s, x) => s + x.marks, 0)).toBeCloseTo(5, 1);
  });

  it('talking to more customers earns more than the same minutes with one', () => {
    const three = scoreCalls([call('a', 10), call('b', 10), call('c', 10)], 5, 30);
    expect(three.reduce((s, x) => s + x.marks, 0)).toBeCloseTo(7.5, 1);
  });

  it('the same customer on another day counts again', () => {
    const r = scoreCalls([call('a', 30, { customer: 'Acme' }), call('b', 30, { customer: 'Acme', day: '2026-11-19' })], 5, 30);
    expect(r.map((x) => x.marks)).toEqual([5, 5]);
  });

  it('an outside-hours call, once approved, earns the same as on a working day and a tenth more', () => {
    const [normal, outside] = scoreCalls([call('n', 45), call('o', 45, { outside: true, day: '2026-11-19' })], 5, 30);
    expect(normal.marks).toBe(6.25);
    expect(outside.marks).toBe(6.88);
  });

  it('one person is paid for at most 8 hours of calls a day, whatever the number of calls', () => {
    const calls = Array.from({ length: 6 }, (_, i) => call(`c${i}`, 120)); // 12 hours of calls in a day
    const r = scoreCalls(calls, 5, 30);
    expect(r.reduce((s, x) => s + x.minutes, 0)).toBe(480);
    expect(r.filter((x) => x.capped)).toHaveLength(2); // four calls fill the 8 hours, the last two are beyond the limit
    expect(r[5].marks).toBe(0);
  });

  it('the limit is per person and per day', () => {
    const r = scoreCalls([call('a', 480), call('b', 480, { person: 'p2' }), call('c', 480, { day: '2026-11-19' })], 5, 30);
    expect(r.every((x) => x.minutes === 480 && !x.capped)).toBe(true);
  });

  it('the results come back in the order the calls were given', () => {
    const r = scoreCalls([call('late', 30, { day: '2026-11-20' }), call('early', 60, { day: '2026-11-18' })], 5, 30);
    expect(r.map((x) => x.id)).toEqual(['late', 'early']);
  });
});
