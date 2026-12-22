import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../site/planner.js';

const at = (h, m = 0) => h * 3600 + m * 60;
const index = {
  calendar: [{ id: 'wk', days: '1111100', start: '2026-01-01', end: '2026-12-31' }],
  exceptions: { '2026-12-25': [['wk', false], ['hol', true]] },
};
const line = (stops, trips, extra = {}) => ({
  stops: Object.fromEntries(stops.map((s) => [s, `Stop ${s}`])),
  patterns: [{ dir: '0', sign: 'North', stops, noOn: [], noOff: [], trips, ...extra }],
});
const TUE = '2026-12-22';
const one = line(['A', 'B'], [['wk', [at(7), 1800]], ['wk', [at(7, 30), 1800]], ['wk', [at(8), 1800]], ['hol', [at(9), 1800]]]);
const leg1 = { route: one, dir: '0', on: 'A', off: 'B' };
const plan = (o) => P.planTrip({ index, date: TUE, start: at(9), early: 15, legs: [leg1], home: 5, change: 5, final: 7, ...o });

test('window edges are inclusive', () => {
  assert.equal(plan({ start: at(8, 37) }).best.rides[0].dep, at(8));
  assert.equal(plan({ start: at(8, 37) }).status, 'ok');
  assert.equal(plan({ start: at(8, 52) }).status, 'ok');
  assert.equal(plan({ start: at(8, 53) }).status, 'early');
});

test('one minute late is never offered', () => {
  const r = plan({ start: at(8, 36) });
  assert.equal(r.best.arrive, at(8, 7));
  assert.equal(r.status, 'early');
  assert.equal(r.best.leave, at(7, 25));
  assert.equal(r.backup.leave, at(6, 55));
});

test('nothing on time', () => assert.equal(plan({ start: at(7) }).status, 'none'));

test('a change needs the full change time', () => {
  const two = line(['C', 'D'], [['wk', [at(8, 34), 600]], ['wk', [at(8, 35), 600]]]);
  const r = plan({ legs: [leg1, { route: two, dir: '0', on: 'C', off: 'D' }] });
  assert.deepEqual(r.best.rides.map((x) => x.dep), [at(8), at(8, 35)]);
});

test('waits for a later last bus to land in the window, and mentions the earlier one', () => {
  const two = line(['C', 'D'], [['wk', [at(8, 35), 300]], ['wk', [at(8, 45), 300]], ['wk', [at(8, 55), 300]]]);
  const legs = [leg1, { route: two, dir: '0', on: 'C', off: 'D' }];
  const r = plan({ legs, start: at(9, 5) });
  assert.equal(r.status, 'ok');
  assert.equal(r.best.arrive, at(8, 57));
  assert.equal(r.earlier.arrive, at(8, 47));
});

test('skips a faster-leaving but slower-arriving connection', () => {
  const two = line(['C', 'D'], [['wk', [at(8, 35), 1500]], ['wk', [at(8, 40), 600]]]);
  const r = plan({ legs: [leg1, { route: two, dir: '0', on: 'C', off: 'D' }] });
  assert.equal(r.best.arrive, at(8, 57));
});

test('after midnight uses the previous service day', () => {
  const late = line(['A', 'B'], [['wk', [at(23, 50), 1200]]]);
  const legs = [{ route: late, dir: '0', on: 'A', off: 'B' }];
  const r = plan({ legs, date: '2026-12-26', start: at(0, 20) }); // Fri is a holiday
  assert.equal(r.status, 'no-service');
  const s = plan({ legs, date: '2026-12-19', start: at(0, 20) }); // Sat, after a normal Fri
  assert.equal(s.best.leave, -at(0, 15));
  assert.equal(s.best.arrive, at(0, 17));
});

test('holiday service replaces weekday service', () => {
  assert.deepEqual([...P.activeServices(index, '2026-12-25')], ['hol']);
  assert.deepEqual([...P.activeServices(index, '2027-01-04')], []);
  assert.equal(plan({ date: '2026-12-25', start: at(9, 45) }).best.rides[0].dep, at(9));
});

test('stop lists respect direction, order and boarding rules', () => {
  const r = line(['A', 'B', 'C'], [['wk', [at(7), 60, 60]]], { noOn: [2], noOff: [0] });
  r.stops.X = 'Stop X';
  r.patterns.push({ dir: '0', sign: 'North', stops: ['A', 'X', 'C'], noOn: [], noOff: [], trips: [['wk', [at(8), 60, 60]]] });
  const ids = (after) => P.stopsFor(index, r, TUE, '0', after).map((s) => s.id);
  assert.deepEqual(ids('B'), ['C']);
  assert.deepEqual(new Set(ids('A')), new Set(['B', 'X', 'C']));
  assert.equal(ids('A').at(-1), 'C');
  assert.deepEqual(P.stopsFor(index, r, '2026-12-27', '0'), []);
  assert.deepEqual(P.findRides(index, r, TUE, { dir: '0', on: 'C', off: 'A' }), []);
});

test('removed stops give no rides', () => {
  assert.equal(plan({ legs: [{ ...leg1, on: 'GONE' }] }).status, 'no-service');
});

test('today is the Las Vegas date in any phone time zone', () => {
  assert.deepEqual(P.lasVegasNow(new Date('2026-12-23T07:30:00Z')), { date: TUE, seconds: at(23, 30) });
});

test('clock text', () => {
  assert.equal(P.formatClock(-300), '11:55 PM');
  assert.equal(P.formatClock(at(24, 5)), '12:05 AM');
  assert.equal(P.formatClock(at(12)), '12:00 PM');
  assert.equal(P.parseClock('09:05'), at(9, 5));
  assert.equal(P.parseClock(''), null);
});
