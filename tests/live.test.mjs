import test from 'node:test';
import assert from 'node:assert/strict';
import { liveRides, withLive } from '../site/planner.js';

const at = (h, m = 0) => h * 3600 + m * 60;
const DATE = '2026-12-22'; // Las Vegas is UTC-8
const index = { calendar: [{ id: 'wk', days: '1111100', start: '2026-01-01', end: '2026-12-31' }], exceptions: {} };
const stops = { A: 'First', B: 'Middle', C: 'Last' };
const pattern = (dir, list, trips) => ({ dir, sign: dir, stops: list, noOn: [], noOff: [], trips });
const route = { stops, patterns: [
  pattern('0', ['A', 'B', 'C'], [['wk', [at(7), 600, 600], 1], ['wk', [at(8), 600, 600], 2], ['wk', [at(23, 55), 600, 600], 3]]),
  pattern('1', ['C', 'B', 'A'], [['wk', [at(7, 25), 600, 600], 1], ['wk', [at(8, 25), 600, 600], 0]]),
] };
const when = (h, m) => new Date(Date.UTC(2026, 11, 22, h + 8, m));
const bus = (stop, due, delay, seen) => ({ datetime: seen.toISOString(), delay, progress: { prev_stop: `rtcsnv-${stop}`, prev_time: due } });
const look = (dir, on, b, seen, date = DATE) => liveRides(index, route, date, { dir, on }, [b], seen.getTime());

test('a running bus keeps its delay at later stops', () => {
  const seen = when(7, 6);
  assert.deepEqual(look('0', 'B', bus('A', at(7), 180, seen), seen), [
    { dep: at(7, 10), late: 3, expected: at(7, 13), near: 'First', passed: false, waiting: false }]);
});
test('a bus beyond the stop is marked as gone', () => {
  const seen = when(7, 12);
  assert.equal(look('0', 'B', bus('B', at(7, 10), 0, seen), seen)[0].passed, true);
});
test('a bus waiting to start is not early', () => {
  const seen = when(6, 50);
  const [r] = look('0', 'B', bus('A', at(7), -600, seen), seen);
  assert.deepEqual([r.late, r.passed, r.waiting], [0, false, true]);
});
test('lateness beyond the break carries into the next trip of the same bus', () => {
  const seen = when(7, 22);
  const b = (delay) => look('1', 'B', bus('B', at(7, 10), delay, seen), seen);
  assert.equal(b(720)[0].late, 7); // due in 7:20, arrives 7:32, next leaves 7:25
  assert.equal(b(120)[0].late, 0);
  assert.equal(b(720)[0].dep, at(7, 35));
});
test('says nothing about a trip that starts much later', () => {
  const seen = when(6, 20);
  assert.deepEqual(look('0', 'B', bus('A', at(7), 0, seen), seen), []);
});
test('ignores stale, unknown and unscheduled buses', () => {
  const seen = when(7, 6);
  const later = new Date(seen.getTime() + 6 * 60000);
  assert.deepEqual(look('0', 'B', bus('A', at(7), 0, seen), later), []);
  assert.deepEqual(look('0', 'B', bus('A', at(7) + 1, 0, seen), seen), []);
  assert.deepEqual(look('0', 'B', { datetime: seen.toISOString(), progress: null }, seen), []);
});
test('after midnight, either way of counting the time works', () => {
  const seen = new Date(Date.UTC(2026, 11, 23, 8, 7)); // 12:07 AM on the 23rd
  for (const due of [at(24, 5), at(0, 5)]) {
    const [r] = look('0', 'C', bus('B', due, 60, seen), seen, '2026-12-23');
    assert.deepEqual([r.dep, r.late], [at(0, 15), 1]);
  }
});

const trip = { leave: at(7, 2), rides: [{ dep: at(7, 7), arr: at(8, 18) }, { dep: at(8, 36), arr: at(8, 44) }] };
const near = (dep, late, passed = false) => [{ dep, late, expected: dep + late * 60, passed }];
const run = (a, b) => withLive(trip, [a, b], { home: 5, change: 5 });
test('early bus moves the leave time; late or gone does not', () => {
  assert.equal(run(near(at(7, 7), -3), null).leave, at(6, 59));
  assert.equal(run(near(at(7, 7), 4), null).leave, trip.leave);
  assert.equal(run(near(at(7, 7), -3, true), null).leave, trip.leave);
  assert.equal(run(near(at(7, 28), -9), null).live[0], null);
});
test('warns about a tight or missed change', () => {
  assert.equal(run(near(at(7, 7), 3), near(at(8, 36), -1)).tight, null);
  assert.deepEqual(run(near(at(7, 7), 10), near(at(8, 36), -6)).tight, { leg: 1, gap: 2 });
  assert.deepEqual(run(near(at(7, 7), 20), null).tight, { leg: 1, gap: -2 });
});
