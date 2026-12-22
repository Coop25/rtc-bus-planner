# Bus arrival planner implementation plan

**Goal:** A GitHub Pages site that says when to leave home to reach work on time by RTC bus.

**Architecture:** A Python script turns the RTC GTFS zip into an index plus one JSON file per route. A pure JavaScript module plans trips from those files; a thin page handles inputs, storage and display. A daily GitHub Action rebuilds and publishes.

**Tech stack:** Python 3 standard library, browser JavaScript modules, `node --test`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-22-bus-arrival-planner-design.md`

## Global constraints
- No runtime dependencies. No personal trips or addresses in the repo.
- Times are seconds from Las Vegas midnight on the chosen date.
- Defaults: 15 minutes early, 5 home, 5 per change, 7 final.

## Review focus
- Start just after midnight: previous-day trips are used.
- Early last bus, later one in the window: the later one is shown and the earlier one mentioned.
- Saved stop missing from a new timetable: ask for it again.
- Phone set to another time zone: "today" still means Las Vegas.
- Broken or truncated feed: the build fails and the live site is untouched.

## Tasks
- [x] 1. `scripts/build_data.py`: `convert(zip_bytes, checked_at) -> (index, routes)`; tests in `tests/test_build_data.py`.
- [x] 2. `site/planner.js`: `lasVegasNow`, `activeServices`, `directions`, `stopsFor`, `findRides`, `planTrip`; tests in `tests/planner.test.mjs`.
- [x] 3. `site/index.html`, `site/style.css`, `site/app.js`: form, saved trip, results; checked in a browser.
- [x] 4. `.github/workflows/publish.yml`: test, build, publish daily, monthly heartbeat.
- [x] 5. Create the public repo, enable Pages, check the live page, add the project to Orca.
