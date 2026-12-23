"""Turn the RTC GTFS zip into small JSON files the page can load.

Usage: python scripts/build_data.py [--zip local.zip] [--out site/data]
"""
import argparse
import collections
import csv
import datetime as dt
import io
import json
import pathlib
import re
import urllib.request
import zipfile

FEED_URL = "https://developer.rtcsnv.com/transitData/google_transit.zip"
MIN_ROUTES, MIN_TRIPS = 20, 5000
DAYS = "monday tuesday wednesday thursday friday saturday sunday".split()


class BadFeed(Exception):
    pass


def seconds(text):
    h, m, s = text.strip().split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def iso(yyyymmdd):
    return f"{yyyymmdd[:4]}-{yyyymmdd[4:6]}-{yyyymmdd[6:]}"


def convert(zip_bytes, checked_at):
    archive = zipfile.ZipFile(io.BytesIO(zip_bytes))

    def rows(name):
        with archive.open(name) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

    info = next(rows("feed_info.txt"))
    stops = {s["stop_id"]: s["stop_name"].strip() for s in rows("stops.txt")}
    trips = {t["trip_id"]: t for t in rows("trips.txt")}
    calls = collections.defaultdict(list)
    for r in rows("stop_times.txt"):
        calls[r["trip_id"]].append((
            int(r["stop_sequence"]), r["stop_id"],
            seconds(r["arrival_time"]), seconds(r["departure_time"]),
            r.get("pickup_type") == "1", r.get("drop_off_type") == "1",
        ))

    # Trips sharing direction, stops and boarding rules share one pattern.
    # A block is the string of trips one bus drives, numbered per route.
    patterns = collections.defaultdict(lambda: collections.defaultdict(list))
    blocks = collections.defaultdict(dict)
    for trip_id, items in calls.items():
        trip = trips[trip_id]
        items.sort()
        key = (
            trip.get("direction_id") or "0",
            re.sub(r"\s*\(.*?\)\s*$", "", trip["trip_headsign"]).strip(),
            tuple(c[1] for c in items),
            tuple(i for i, c in enumerate(items) if c[4]),
            tuple(i for i, c in enumerate(items) if c[5]),
        )
        # First departure, then gaps to each later stop: repeats compress well.
        times = [items[0][3]] + [b[3] - a[3] for a, b in zip(items, items[1:])]
        block, numbers = trip.get("block_id"), blocks[trip["route_id"]]
        patterns[trip["route_id"]][key].append(
            [trip["service_id"], times, numbers.setdefault(block, len(numbers) + 1) if block else 0])

    route_list, route_files = [], {}
    for r in rows("routes.txt"):
        if r["route_id"] not in patterns:
            continue
        name = r["route_short_name"].strip()
        key = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        if key in route_files:
            raise BadFeed(f"two routes named {name}")
        packed = [
            {"dir": k[0], "sign": k[1], "stops": k[2], "noOn": k[3], "noOff": k[4], "trips": v}
            for k, v in patterns[r["route_id"]].items()
        ]
        used = {s for p in packed for s in p["stops"]}
        route_files[key] = {"stops": {s: stops[s] for s in sorted(used)}, "patterns": packed}
        route_list.append({
            "key": key, "name": name, "long": r["route_long_name"].strip(),
            "color": "#" + (r["route_color"] or "444444"),
            "text": "#" + (r["route_text_color"] or "FFFFFF"),
        })
    route_list.sort(key=lambda r: (not r["name"][0].isdigit(), r["name"]))

    exceptions = collections.defaultdict(list)
    for r in rows("calendar_dates.txt"):
        exceptions[iso(r["date"])].append([r["service_id"], r["exception_type"] == "1"])
    index = {
        "version": info["feed_version"].strip(),
        "start": iso(info["feed_start_date"]), "end": iso(info["feed_end_date"]),
        "checkedAt": checked_at,
        "calendar": [
            {"id": c["service_id"], "days": "".join(c[d] for d in DAYS),
             "start": iso(c["start_date"]), "end": iso(c["end_date"])}
            for c in rows("calendar.txt") if any(c[d] == "1" for d in DAYS)
        ],
        "exceptions": exceptions,
        "routes": route_list,
    }
    return index, route_files


def check(index, route_files, today):
    count = sum(len(p["trips"]) for r in route_files.values() for p in r["patterns"])
    if len(route_files) < MIN_ROUTES or count < MIN_TRIPS:
        raise BadFeed(f"only {len(route_files)} routes and {count} trips")
    if index["end"] < today:
        raise BadFeed(f"timetable expired {index['end']}")
    return count


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip")
    ap.add_argument("--out", default="site/data")
    args = ap.parse_args()
    if args.zip:
        data = pathlib.Path(args.zip).read_bytes()
    else:
        req = urllib.request.Request(FEED_URL, headers={"User-Agent": "rtc-bus-planner"})
        with urllib.request.urlopen(req, timeout=120) as res:
            data = res.read()
    now = dt.datetime.now(dt.timezone.utc)
    index, route_files = convert(data, now.strftime("%Y-%m-%dT%H:%M:%SZ"))
    count = check(index, route_files, now.date().isoformat())
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, body in [("index", index), *route_files.items()]:
        text = json.dumps(body, separators=(",", ":"))
        (out / f"{name}.json").write_text(text, encoding="utf-8")
    print(f"{index['version']}: {len(route_files)} routes, {count} trips")


if __name__ == "__main__":
    main()
