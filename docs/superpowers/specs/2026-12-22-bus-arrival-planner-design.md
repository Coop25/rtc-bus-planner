# Bus arrival planner: short design

Status: approved 2026-12-22

## Intent
A phone-friendly web page that answers "when do I leave to get to work on time?" for RTC Southern Nevada buses. The user picks the buses and stops; the page finds the best departure. It should suit commutes where the first or last stretch is walked, scootered or cycled.

## Goals
- Enter a start time, get a leave-home time and each step of the trip.
- Work for any RTC route, with one or more buses.
- Remember the trip on the device, so daily use only means changing the time.
- Cost nothing to run.

## Non-goals (version one)
- Choosing routes automatically, or looking up addresses.
- Live delays, accounts, notifications, agencies other than RTC.

## Must not happen
- Showing a late arrival as if it were on time.
- Using an expired timetable without saying so.
- Publishing anyone's home or work address.

## Approaches
1. **User picks buses and stops (chosen by the user).** Simple and easy to check; the user must know their buses.
2. **Automatic routing between addresses.** Easier for strangers, but much larger, needs an outside address lookup, and mostly duplicates existing apps.

## Behaviour
**Inputs:** date; start time; most minutes early (default 15); an ordered list of buses, each with route, direction, boarding stop and exit stop; minutes from home to the first stop (5), per bus change (5), and from the last stop to work (7). Optional: minutes from the second-to-last exit stop to work, to compare skipping the last bus.

**Best trip:** the latest departure from home that arrives between start time minus the early limit and start time. Among equal departures, the earliest arrival wins. Each change needs at least the entered change time.

**Nothing in the window:** show the latest-arriving trip that is still on time, and say how early it is. If no on-time trip exists, say so. Never suggest a late one.

**Backup:** the next earlier departure on the first bus.

**Skip the last bus:** when filled in, show it as a second result with its own leave time.

**Dates:** Las Vegas time always. Apply weekday, weekend and holiday exceptions from the feed. Include trips from the previous service day that run past midnight.

**Changed timetables:** if a saved route or stop no longer exists, ask the user to pick it again.

**Page status:** label times "scheduled, not live", and show the timetable version, its valid dates and when it was last checked.

## How it is built (Claude's calls)
- A new public GitHub repo with default branch `master`, served by GitHub Pages. Proposed name: `rtc-bus-planner`.
- Plain HTML, CSS and JavaScript, no framework. Trip logic sits in its own module with tests.
- A Python script (standard library only) converts https://developer.rtcsnv.com/transitData/google_transit.zip into one small file per route plus an index. All 39 routes measured about 130 KB compressed.
- A daily GitHub Action downloads, checks, converts and publishes. If a download or check fails, the last good data stays live.
- GitHub turns off scheduled jobs in public repos after 60 days without activity, so the job commits a small "last checked" file monthly.
- Inputs are saved in browser storage only. The repo ships with no personal trip in it.

## Checks
- Tests: window edges, no trip in the window, missed connections, past-midnight trips, holidays, removed stops.
- A real two-bus commute is checked locally against the published feed; personal trips are never committed.

## Left to the builder
Visual styling, data file layout, and stop-picker details.
