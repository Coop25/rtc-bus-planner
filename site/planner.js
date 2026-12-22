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
      runs: p.trips.flatMap(([service, times]) => [
        ...(today.has(service) ? [{ times, offset: 0 }] : []),
        ...(before.has(service) ? [{ times, offset: -DAY }] : []),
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
