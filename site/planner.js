// Trip logic only: no page access. Times are seconds from midnight in
// Las Vegas on the chosen date, so they can be negative or pass 86400.
export const DAY = 86400;
// Yesterday's trips are included for starts near midnight. Anything arriving
// longer than this before the start is not a sensible way to get to work.
const MAX_WAIT = 6 * 3600;

export function lasVegasNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, seconds: +p.hour * 3600 + +p.minute * 60 + +p.second };
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})/.exec(text || '');
  return m ? +m[1] * 3600 + +m[2] * 60 : null;
}

export function formatClock(seconds) {
  const t = ((seconds % DAY) + DAY) % DAY;
  const h = Math.floor(t / 3600);
  const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

export function activeServices(index, date) {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const on = new Set(index.calendar
    .filter((c) => c.days[weekday] === '1' && c.start <= date && date <= c.end)
    .map((c) => c.id));
  for (const [id, added] of index.exceptions[date] || []) {
    if (added) on.add(id); else on.delete(id);
  }
  return on;
}

function runningPatterns(index, route, date, dir) {
  const today = activeServices(index, date);
  const before = activeServices(index, addDays(date, -1));
  return route.patterns
    .filter((p) => dir == null || p.dir === dir)
    .map((p) => ({
      ...p,
      runs: p.trips.flatMap(([service, times, block]) => [
        ...(today.has(service) ? [{ times, offset: 0, block: `${service}/${block}`, linked: block > 0 }] : []),
        ...(before.has(service) ? [{ times, offset: -DAY, block: `${service}/${block}`, linked: block > 0 }] : []),
      ]),
    }))
    .filter((p) => p.runs.length);
}

export function directions(index, route, date) {
  const counts = new Map();
  for (const p of runningPatterns(index, route, date)) {
    if (!counts.has(p.dir)) counts.set(p.dir, new Map());
    const signs = counts.get(p.dir);
    signs.set(p.sign, (signs.get(p.sign) || 0) + p.runs.length);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([id, signs]) => ({
    id, label: [...signs].sort((a, b) => b[1] - a[1])[0][0],
  }));
}

// Stops in travel order. With `after`, only stops you can reach from it.
export function stopsFor(index, route, date, dir, after = null) {
  const order = [];
  const allowed = new Set();
  const patterns = runningPatterns(index, route, date, dir).sort((a, b) => b.stops.length - a.stops.length);
  for (const p of patterns) {
    let at = -1;
    let reached = false;
    p.stops.forEach((id, i) => {
      const known = order.indexOf(id);
      if (known >= 0) at = known;
      else order.splice(++at, 0, id);
      if (after == null ? !p.noOn.includes(i) : reached && id !== after && !p.noOff.includes(i)) allowed.add(id);
      if (id === after && !p.noOn.includes(i)) reached = true;
    });
  }
  return order.filter((id) => allowed.has(id)).map((id) => ({ id, name: route.stops[id] }));
}

export function findRides(index, route, date, { dir, on, off }) {
  const rides = [];
  for (const p of runningPatterns(index, route, date, dir)) {
    const pairs = [];
    p.stops.forEach((id, i) => {
      if (id !== on || p.noOn.includes(i)) return;
      const j = p.stops.findIndex((s, k) => k > i && s === off && !p.noOff.includes(k));
      if (j > 0) pairs.push([i, j]);
    });
    for (const { times, offset } of pairs.length ? p.runs : []) {
      let t = offset;
      const at = times.map((gap) => (t += gap));
      for (const [i, j] of pairs) rides.push({ dep: at[i], arr: at[j] });
    }
  }
  return rides.sort((a, b) => a.dep - b.dep || a.arr - b.arr);
}

const soonest = (rides) => rides.reduce((a, b) => (!a || b.arr < a.arr ? b : a), null);

/**
 * legs: [{ route, dir, on, off }] with `route` a loaded route file.
 * start: seconds. early, home, change, final: minutes.
 * status: 'ok' (inside the window), 'early' (on time but before it),
 * 'none' (nothing gets there on time), 'no-service' (see `leg`).
 */
export function planTrip({ index, date, start, early, legs, home, change, final }) {
  const rides = legs.map((l) => findRides(index, l.route, date, l));
  const idle = rides.findIndex((r) => !r.length);
  if (idle >= 0) return { status: 'no-service', leg: idle };

  const finish = (chain) => ({
    leave: chain[0].dep - home * 60, rides: chain, arrive: chain.at(-1).arr + final * 60,
  });
  const onward = (chain, i) => rides[i].filter((r) => r.dep >= chain.at(-1).arr + change * 60);

  const trips = [];
  for (const first of rides[0]) {
    const chain = [first];
    for (let i = 1; i < legs.length; i++) {
      const next = soonest(onward(chain, i));
      if (!next) break;
      chain.push(next);
    }
    if (chain.length === legs.length) trips.push(finish(chain));
  }
  const better = (a, b) => (!a || b.leave > a.leave || (b.leave === a.leave && b.arrive < a.arrive) ? b : a);
  const onTime = trips.filter((t) => t.arrive <= start && t.arrive >= start - MAX_WAIT);
  const quickest = onTime.reduce(better, null);
  if (!quickest) return { status: 'none' };

  // Leaving later is always better, so only the last bus can still be tuned:
  // if the first connection is too early, a later one may land in the window.
  const opens = start - early * 60;
  let best = quickest;
  let earlier = null;
  if (quickest.arrive < opens && legs.length > 1) {
    const upTo = quickest.rides.slice(0, -1);
    const later = soonest(onward(upTo, legs.length - 1).filter((r) => {
      const arrive = r.arr + final * 60;
      return arrive >= opens && arrive <= start;
    }));
    if (later) {
      best = finish([...upTo, later]);
      earlier = quickest;
    }
  }
  const backup = onTime.filter((t) => t.leave < best.leave).reduce(better, null);
  return { status: best.arrive >= opens ? 'ok' : 'early', best, earlier, backup };
}

/**
 * Live estimates for one leg from bustimes.org's bus list. Each bus reports the
 * last stop it passed, when it was due there, and how late it is (seconds).
 * That pins down its exact trip, and the next trip the same bus will drive.
 * Returns [{ dep, late, expected, near, passed, waiting }], times in seconds.
 */
export function liveRides(index, route, date, { dir, on }, buses, nowMs = Date.now()) {
  const runs = [];
  for (const p of runningPatterns(index, route, date)) {
    for (const run of p.runs) {
      let t = run.offset;
      runs.push({ p, at: run.times.map((gap) => (t += gap)), block: `${run.block}/${run.offset}`, linked: run.linked });
    }
  }
  const out = [];
  for (const bus of buses) {
    const { prev_stop: prev, prev_time: due } = bus.progress || {};
    const seen = new Date(bus.datetime);
    if (!prev || due == null || bus.delay == null || !(nowMs - seen < 5 * 60000)) continue;
    const local = lasVegasNow(seen);
    const now = local.seconds + (Date.parse(local.date) - Date.parse(date)) / 1000;
    const stop = prev.replace(/^rtcsnv-/i, '');
    let hit = null;
    for (const run of runs) {
      run.p.stops.forEach((id, i) => {
        // The feed may count past midnight or start again, so compare clock times
        // and require the trip to be happening about now.
        if (id === stop && (run.at[i] - due) % DAY === 0 && Math.abs(run.at[i] + bus.delay - now) < 3600) hit ||= { run, i };
      });
    }
    if (!hit) continue;
    const start = hit.run.at[0];
    // A bus waiting at the end of the line looks early but leaves on schedule.
    const late = start < now ? bus.delay : Math.max(0, now - start);
    const add = (run, delay, from, waiting) => {
      if (run.p.dir !== dir) return;
      run.p.stops.forEach((id, i) => {
        if (id !== on || run.p.noOn.includes(i)) return;
        // Too much can change before a bus even starts this trip.
        if (waiting && run.at[i] - now > 45 * 60) return;
        out.push({ dep: run.at[i], late: Math.round(delay / 60), expected: run.at[i] + delay, near: route.stops[stop], passed: i <= from, waiting });
      });
    };
    add(hit.run, late, start < now ? hit.i : -1, start >= now);
    if (!hit.run.linked) continue;
    const next = runs.filter((r) => r.block === hit.run.block && r.at[0] > start).sort((a, b) => a.at[0] - b.at[0])[0];
    if (next) add(next, Math.max(0, hit.run.at.at(-1) + late - next.at[0]), -1, true);
  }
  return out;
}

/**
 * Adds live estimates to a planned trip; rides[i] comes from liveRides or is null.
 * A late bus never moves the leave time: it can make time up. An early one does.
 */
export function withLive(trip, rides, { home, change }) {
  const live = trip.rides.map((r, i) => (rides[i] || []).find((x) => x.dep === r.dep) || null);
  const leave = Math.min(trip.leave, live[0] && !live[0].passed ? live[0].expected - home * 60 : trip.leave);
  // Estimate each change by assuming a bus stays as late as it is now.
  let tight = null;
  for (let i = 1; i < trip.rides.length && !tight; i++) {
    if (!live[i - 1] && !live[i]) continue;
    const off = trip.rides[i - 1].arr + (live[i - 1]?.late || 0) * 60;
    const on = trip.rides[i].dep + (live[i]?.late || 0) * 60;
    const gap = Math.floor((on - off) / 60);
    if (gap < change) tight = { leg: i, gap };
  }
  return { live, leave, tight };
}
