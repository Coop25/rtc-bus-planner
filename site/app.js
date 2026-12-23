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

// Live boards are bustimes.org's own stop pages, shown in frames. Frames are
// kept while the stops stay the same, so typing a new time doesn't reload them.
let boards = '';
let boardsAt = 0;
function showLive(best, legs) {
  const box = $('live');
  box.hidden = !best || $('date').value !== P.lasVegasNow().date;
  if (box.hidden) return;
  const want = trip.legs.map((l) => `${l.route}:${l.on}`).join();
  if (want !== boards || Date.now() - boardsAt > 55000) {
    boards = want;
    boardsAt = Date.now();
    $('boards').replaceChildren(...legs.map((l, i) => {
      const url = `https://bustimes.org/stops/rtcsnv-${encodeURIComponent(l.on)}`;
      const name = l.route.stops[l.on];
      return el('section', { className: 'card board' },
        el('h3', {}, badge(info(trip.legs[i].route)), ` ${name}`),
        el('p', { className: 'find' }),
        el('iframe', { src: `${url}#departures`, title: `Live times for ${name}`, loading: 'lazy', referrerPolicy: 'no-referrer' }),
        el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open on bustimes.org \u2197' }));
    }));
  }
  document.querySelectorAll('#boards .find').forEach((p, i) => {
    const t = best.rides[i].dep;
    const h = Math.floor((((t % P.DAY) + P.DAY) % P.DAY) / 3600);
    const clock24 = `${String(h).padStart(2, '0')}:${String(Math.floor((t % 3600 + 3600) % 3600 / 60)).padStart(2, '0')}`;
    p.replaceChildren('Your bus is scheduled at ', el('strong', { textContent: clock24 }), '. Look for its Expected time.');
  });
}

function tripCard(t, legs, start) {
  const top = el('div', { className: 'leave' }, el('p', { textContent: 'Leave home at' }),
    el('p', { className: 'big', textContent: P.formatClock(t.leave) }));
  const now = P.lasVegasNow();
  if (t.leave < 0) top.append(el('p', { textContent: 'the day before' }));
  else if ($('date').value === now.date && t.leave < now.seconds) top.append(el('p', { textContent: 'This time has already passed today.' }));
  const list = el('ol', { className: 'steps' });
  t.rides.forEach((ride, i) => {
    const r = info(trip.legs[i].route);
    const stop = legs[i].route.stops[legs[i].on];
    list.append(
      step(ride.dep, 'ride', r.color, badge(r), ` from ${stop}`),
      step(ride.arr, 'off', r.color, `Get off at ${legs[i].route.stops[legs[i].off]}`));
  });
  list.append(step(t.arrive, 'end', null, el('strong', { textContent: 'At work' }), `, ${minutesEarly(t, start)}`));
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
    showLive(shown, legs);
    const checked = new Date(index.checkedAt).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium' });
    $('about').textContent = `Trip times are scheduled. Live boards come from bustimes.org. RTC timetable "${index.version}", valid ${index.start} to ${index.end}, last checked ${checked}. Not affiliated with RTC.`;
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
// The boards don't update themselves. Leave them alone while one is in use.
setInterval(() => {
  if (!document.hidden && document.activeElement?.tagName !== 'IFRAME') refresh();
}, 60000);
$('trip').open = trip.legs.some((l) => !l.off);
refresh(true);
