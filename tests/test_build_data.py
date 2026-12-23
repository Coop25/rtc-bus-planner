import io
import pathlib
import sys
import unittest
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "scripts"))
import build_data as b

FILES = {
    "feed_info.txt": "feed_version,feed_start_date,feed_end_date\nTest_1,20260101,20261231\n",
    "routes.txt": "route_id,route_short_name,route_long_name,route_color,route_text_color\n9,RED LINE,Red,FF0000,FFFFFF\n",
    "stops.txt": "stop_id,stop_name\nA,First\nB,Second\nZ,Unused\n",
    "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id,block_id\n9,1,t1,North (Race Week),0,b7\n9,1,t2,North,0,\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n"
                      "t1,24:10:00,24:10:00,B,10,1,0\nt1,23:50:00,23:50:00,A,2,0,1\n"
                      "t2,08:00:00,08:00:00,A,1,0,1\nt2,08:20:30,08:20:30,B,2,1,0\n",
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                    "1,1,1,1,1,1,0,0,20260101,20261231\n77,0,0,0,0,0,0,0,20260101,20261231\n",
    "calendar_dates.txt": "service_id,date,exception_type\n1,20261225,2\n77,20261225,1\n",
}


def feed():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in FILES.items():
            z.writestr(name, text)
    return buf.getvalue()


class ConvertTest(unittest.TestCase):
    def setUp(self):
        self.index, self.routes = b.convert(feed(), "now")

    def test_groups_trips_and_orders_stops_numerically(self):
        self.assertEqual(list(self.routes), ["red-line"])
        (p,) = self.routes["red-line"]["patterns"]
        self.assertEqual(p["sign"], "North")
        self.assertEqual(p["stops"], ("A", "B"))
        self.assertEqual((p["noOn"], p["noOff"]), ((1,), (0,)))
        self.assertEqual(p["trips"], [["1", [85800, 1200], 1], ["1", [28800, 1230], 0]])

    def test_only_used_stops_and_working_calendars(self):
        self.assertEqual(self.routes["red-line"]["stops"], {"A": "First", "B": "Second"})
        self.assertEqual([c["id"] for c in self.index["calendar"]], ["1"])
        self.assertEqual(self.index["exceptions"]["2026-12-25"], [["1", False], ["77", True]])

    def test_rejects_truncated_feed(self):
        with self.assertRaises(b.BadFeed):
            b.check(self.index, self.routes, "2026-06-01")

    def test_rejects_expired_feed(self):
        old = b.MIN_ROUTES, b.MIN_TRIPS
        b.MIN_ROUTES = b.MIN_TRIPS = 1
        try:
            self.assertEqual(b.check(self.index, self.routes, "2026-12-31"), 2)
            with self.assertRaises(b.BadFeed):
                b.check(self.index, self.routes, "2027-01-01")
        finally:
            b.MIN_ROUTES, b.MIN_TRIPS = old


if __name__ == "__main__":
    unittest.main()
