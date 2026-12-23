import * as P from './planner.js';

const $ = (id) => document.getElementById(id);
const KEY = 'rtc-bus-planner';
const NUMBERS = ['early', 'home', 'change', 'final', 'skip'];
const blankLeg = () => ({ route: '', dir: '', on: '', off: '' });
const trip = { start: '09:00', early: 15, home: 5, change: 5, final: 7, skip: '', legs: [blankLeg()] };
const loaded = new Map();
let index;
let turn = 0;
let dateIsToday = true;

try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved && Array.isArray(saved.legs) && saved.legs.length) Object.assign(trip, saved);
} catch { /* unreadable or blocked storage: use the defaults */ }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(trip)); } catch { /* storage blocked */ }
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function load(name) {
  if (!loaded.has(name)) {
    const job = fetch(`data/${name}.json`, { cache: 'no-cache' }).then((res) => {
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return res.json();
    });
    loaded.set(name, job);
    job.catch(() => loaded.delete(name));
  }
  return loaded.get(name);
}

const info = (key) => index.routes.find((r) => r.key === key);
const badge = (r) => {
  const b = el('span', { className: 'badge', textContent: r.name });
  b.style.background = r.color;
  b.style.color = r.text;
  return b;
};

function picker(label, options, value, missing, onPick) {
  const select = el('select', { disabled: !options.length && !value });
  select.append(el('option', { value: '', textContent: 'Choose' }));
  for (const o of options) select.append(el('option', { value: o.id, textContent: o.name }));
  if (value && !options.some((o) => o.id === value)) {
    select.append(el('option', { value, textContent: missing }));
    select.classList.add('missing');
  }
  select.value = value;
  select.addEventListener('change', () => onPick(select.value));
  return el('label', { textContent: label }, select);
}

function legForm(leg, i, route) {
  const date = $('date').value;
  const change = (patch) => { Object.assign(leg, patch); save(); refresh(true); };
  const head = el('header', {}, el('h2', { textContent: `Bus ${i + 1}` }));
  if (trip.legs.length > 1) {
    head.append(el('button', {
      type: 'button', textContent: 'Remove', ariaLabel: `Remove bus ${i + 1}`,
      onclick: () => { trip.legs.splice(i, 1); save(); refresh(true); },
    }));
  }
  const dirs = route ? P.directions(index, route, date) : [];
  const ons = route && leg.dir ? P.stopsFor(index, route, date, leg.dir) : [];
  const offs = route && leg.on ? P.stopsFor(index, route, date, leg.dir, leg.on) : [];
  const gone = (id) => (route?.stops[id] ? `${route.stops[id]} (not served this day)` : 'No longer in the timetable: pick again');
  return el('div', { className: 'leg', role: 'group', ariaLabel: `Bus ${i + 1}` }, head,
    picker('Bus', index.routes.map((r) => ({ id: r.key, name: `${r.name} ${r.long}` })), leg.route,
      'No longer in the timetable: pick again', (route) => change({ route, dir: '', on: '', off: '' })),
    picker('Direction', dirs.map((d) => ({ id: d.id, name: d.label })), leg.dir,
      'Not running this day', (dir) => change({ dir, on: '', off: '' })),
    picker('Get on at', ons, leg.on, gone(leg.on), (on) => change({ on, off: '' })),
    picker('Get off at', offs, leg.off, gone(leg.off), (off) => change({ off })));
}

function clock(seconds) {
  if (seconds < 0) return `${P.formatClock(seconds)} the day before`;
  return P.formatClock(seconds);
}

function minutesEarly(t, start) {
  const n = Math.floor(start / 60) - Math.floor(t.arrive / 60);
  if (n < 60) return n ? `${n} min early` : 'right on time';
  return `${Math.floor(n / 60)} hr ${n % 60} min early`;
}

function step(seconds, kind, color, ...content) {
  const li = el('li', { className: kind }, el('time', { textContent: P.formatClock(seconds) }), el('div', {}, ...content));
  if (color) li.style.setProperty('--c', color);
  return li;
}

// Live bus positions come straight from bustimes.org, which lets other sites
// read this list. Only the routes in the trip are asked for, once a minute.
const FEED = 'https://bustimes.org/vehicles.json';
const IDS = `${KEY}-services`;
const live = new Map(); // route key -> { at, buses, done }
let ids = {};
try { ids = JSON.parse(localStorage.getItem(IDS)) || {}; } catch { /* learn them again */ }
let learnedAt = 0;

async function readFeed(query) {
  const res = await fetch(`${FEED}?${query}`, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`bustimes.org: ${res.status}`);
  return res.json();
}

const sameLine = (bus, name) => bus.service?.line_name?.toUpperCase() === name.toUpperCase();

async function busesOn(name) {
  if (ids[name]) {
    const buses = (await readFeed(`service=${ids[name]}`)).filter((b) => sameLine(b, name));
    if (buses.length) return buses;
  }
  // Their number for this route is unknown or has changed: find it in the full list.
  if (Date.now() - learnedAt < 5 * 60000) return [];
  learnedAt = Date.now();
  const all = await readFeed('operator=RTCSNV');
  for (const b of all) if (b.service?.line_name && b.service_id) ids[b.service.line_name.toUpperCase()] = b.service_id;
  try { localStorage.setItem(IDS, JSON.stringify(ids)); } catch { /* storage blocked */ }
  return all.filter((b) => sameLine(b, name));
}

// Buses are only tracked shortly before they reach you, so don't ask earlier.
function wantsLive(ride) {
  const now = P.lasVegasNow();
  const wait = ride.dep - now.seconds;
  return $('date').value === now.date && wait > -30 * 60 && wait < 2 * 3600;
}

async function updateLive(best) {
  const keys = [...new Set(best.rides.flatMap((r, i) => (wantsLive(r) ? [trip.legs[i].route] : [])))]
    .filter((k) => !(Date.now() - live.get(k)?.at < 50000));
  if (!keys.length) return;
  for (const k of keys) live.set(k, { ...live.get(k), at: Date.now() });
  // One at a time, so the full list is fetched at most once.
  for (const k of keys) {
    let buses = null;
    try { buses = await busesOn(info(k).name.toUpperCase()); } catch (err) { console.warn(err); }
    live.set(k, { at: Date.now(), buses, done: true });
  }
  refresh();
}

function liveText(ride, leg, l) {
  if (!wantsLive(ride)) return [];
  const got = live.get(leg.key);
  const link = (text) => el('a', { href: `https://bustimes.org/stops/rtcsnv-${encodeURIComponent(leg.on)}`, target: '_blank', rel: 'noopener noreferrer', textContent: text });
  if (l?.passed) return [el('p', { className: 'live off-time' }, el('strong', { textContent: 'This bus has already gone past.' }))];
  if (l) {
    const how = l.late > 0 ? `${l.late} min late` : l.late < 0 ? `${-l.late} min early` : 'on time';
    return [
      el('p', { className: `live ${l.late ? 'off-time' : 'on-time'}` },
        el('strong', { textContent: `Live: about ${P.formatClock(l.expected)}` }), `, ${how}`),
      el('p', { className: 'soft' }, l.waiting ? 'Bus not on this trip yet. Last at ' : 'Bus last at ', `${l.near}. `, link('Stop board \u2197')),
    ];
  }
  if (!got?.done) return [el('p', { className: 'soft', textContent: 'Checking live time\u2026' })];
  if (!got.buses) return [el('p', { className: 'soft' }, 'Live time unavailable. ', link('Stop board \u2197'))];
  return [el('p', { className: 'soft' }, 'No live time for this bus yet. ', link('Stop board \u2197'))];
}

function tripCard(t, legs, start) {
  const names = trip.legs.map((l) => info(l.route).name);
  const rides = t.rides.map((ride, i) => {
    const buses = wantsLive(ride) && live.get(trip.legs[i].route)?.buses;
    return buses ? P.liveRides(index, legs[i].route, $('date').value, legs[i], buses) : null;
  });
  const now = P.lasVegasNow();
  const est = P.withLive(t, rides, { home: Number(trip.home) || 0, change: legs.length > 1 ? Number(trip.change) || 0 : 0 });
  const top = el('div', { className: 'leave' }, el('p', { textContent: 'Leave home at' }),
    el('p', { className: 'big', textContent: P.formatClock(est.leave) }));
  if (est.leave < t.leave) top.append(el('p', { textContent: `Your bus is running early. Scheduled leave time was ${P.formatClock(t.leave)}.` }));
  if (t.leave < 0) top.append(el('p', { textContent: 'the day before' }));
  else if ($('date').value === now.date && est.leave < now.seconds) top.append(el('p', { textContent: 'This time has already passed today.' }));
  const list = el('ol', { className: 'steps' });
  t.rides.forEach((ride, i) => {
    const r = info(trip.legs[i].route);
    const stop = legs[i].route.stops[legs[i].on];
    if (est.tight?.leg === i) {
      const { gap } = est.tight;
      list.append(el('li', { className: 'alert' }, el('div', {}, el('p', { className: 'warn', textContent: gap < 0
        ? `You may miss this ${names[i]}: at the current delay it leaves ${-gap} min before you get off.`
        : `Tight change: about ${gap} min to catch this ${names[i]}.` }))));
    }
    list.append(
      step(ride.dep, 'ride', r.color, badge(r), ` from ${stop}`, ...liveText(ride, { ...legs[i], key: trip.legs[i].route }, est.live[i])),
      step(ride.arr, 'off', r.color, `Get off at ${legs[i].route.stops[legs[i].off]}`));
  });
  list.append(step(t.arrive, 'end', null, el('strong', { textContent: 'At work' }),
    est.tight?.gap < 0 ? ' only if you make every change' : `, ${minutesEarly(t, start)}`));
  return el('div', { className: 'card' }, top, list);
}

const warn = (text) => el('p', { className: 'warn', textContent: text });
const line = (title, text) => el('div', { className: 'card pad' }, el('h2', { textContent: title }), el('p', { textContent: text }));

let shown = null;
function results(legs) {
  shown = null;
  const date = $('date').value;
  const start = P.parseClock($('start').value);
  if (!date || start == null) return [warn('Enter a start time and date.')];
  if (date < index.start || date > index.end) return [warn(`The timetable only covers ${index.start} to ${index.end}.`)];
  if (trip.legs.some((l) => !l.route || !l.dir || !l.on || !l.off)) {
    return [el('p', { className: 'card pad', textContent: 'Choose your buses and stops under "Your trip" to see when to leave.' })];
  }
  const lost = legs.findIndex((l) => !l.route || !l.route.stops[l.on] || !l.route.stops[l.off]);
  if (lost >= 0) return [warn(`The timetable changed. Pick bus ${lost + 1}'s route and stops again.`)];

  const minutes = Object.fromEntries(['early', 'home', 'change', 'final'].map((k) => [k, Number(trip[k]) || 0]));
  const base = { index, date, start, ...minutes };
  const r = P.planTrip({ ...base, legs });
  const out = [];
  if (r.status === 'no-service') out.push(warn(`${info(trip.legs[r.leg].route).name} has no trips between those stops on this date.`));
  if (r.status === 'none') out.push(warn('No trip gets you there on time.'));
  if (r.best) {
    shown = r.best;
    if (r.status === 'early') out.push(warn(`Nothing arrives within ${minutes.early} minutes of your start. This is the closest trip that isn't late.`));
    out.push(tripCard(r.best, legs, start));
    if (r.earlier) out.push(line('Catch an earlier bus at the last change', `Same leave time, but at work by ${clock(r.earlier.arrive)}.`));
    if (r.backup) out.push(line('Safer: one bus earlier', `Leave at ${clock(r.backup.leave)}, at work by ${clock(r.backup.arrive)}.`));
  }
  if (legs.length > 1 && trip.skip !== '') {
    const s = P.planTrip({ ...base, legs: legs.slice(0, -1), final: Number(trip.skip) || 0 });
    const name = info(trip.legs.at(-1).route).name;
    out.push(line(`Skip the ${name}`, s.best
      ? `Leave at ${clock(s.best.leave)}, get off at ${clock(s.best.rides.at(-1).arr)}, at work by ${clock(s.best.arrive)} (${minutesEarly(s.best, start)}).`
      : 'No trip gets you there on time this way.'));
  }
  return out;
}

async function refresh(redrawForm = false) {
  const mine = ++turn;
  try {
    index = await load('index');
    const files = await Promise.all(trip.legs.map((l) => (info(l.route) ? load(l.route) : null)));
    if (mine !== turn) return;
    if (redrawForm) {
      const spot = [...$('legs').querySelectorAll('select')].indexOf(document.activeElement);
      $('legs').replaceChildren(...trip.legs.map((l, i) => legForm(l, i, files[i])));
      if (spot >= 0) $('legs').querySelectorAll('select')[spot]?.focus();
      $('skip-row').hidden = $('change-row').hidden = trip.legs.length < 2;
    }
    const legs = trip.legs.map((l, i) => ({ ...l, route: files[i] }));
    $('result').replaceChildren(...results(legs));
    if (shown) updateLive(shown);
    const checked = new Date(index.checkedAt).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium' });
    $('about').textContent = `Trip times are scheduled. Live times are estimates from bustimes.org. RTC timetable "${index.version}", valid ${index.start} to ${index.end}, last checked ${checked}. Not affiliated with RTC.`;
  } catch (err) {
    console.error(err);
    if (mine === turn) $('result').replaceChildren(warn('Could not load the timetable. Check your connection and reload the page.'));
  }
}

$('start').value = trip.start;
$('date').value = P.lasVegasNow().date;
for (const id of NUMBERS) {
  $(id).value = trip[id];
  $(id).addEventListener('input', () => { trip[id] = $(id).value; save(); refresh(); });
}
$('start').addEventListener('input', () => { trip.start = $('start').value; save(); refresh(); });
$('date').addEventListener('input', () => { dateIsToday = $('date').value === P.lasVegasNow().date; refresh(true); });
$('add').addEventListener('click', () => { trip.legs.push(blankLeg()); save(); refresh(true); });
$('form').addEventListener('submit', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  // A page left open overnight should move on to the new day.
  if (dateIsToday) $('date').value = P.lasVegasNow().date;
  loaded.clear();
  refresh(true);
});
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
$('trip').open = trip.legs.some((l) => !l.off);
refresh(true);
