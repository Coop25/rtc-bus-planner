# RTC Bus Planner

Tells you when to leave home to reach work on time by Las Vegas RTC bus. You pick the buses and stops.

**Use it:** https://coop25.github.io/rtc-bus-planner/

- Times are scheduled. For today's trips, the page also estimates live times from bus positions on bustimes.org.
- Your trip is saved in your browser only.
- The timetable is refreshed daily from RTC's public feed.

## Run it locally
```
python scripts/build_data.py
python -m http.server 8000 --directory site
```
Tests: `npm test` and `python -m unittest discover -s tests`

Not affiliated with RTC of Southern Nevada.
