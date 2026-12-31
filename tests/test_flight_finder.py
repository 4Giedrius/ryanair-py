import unittest
from datetime import date, datetime, time
from unittest.mock import Mock

from flight_finder import (
    FlightFinder,
    build_ryanair_booking_urls,
    calculate_leave_days,
    calculate_timing_metrics,
    find_holiday_opportunities,
    score_trip,
)
from ryanair.types import DailyFare, RouteInfo


class TestFlightFinderLogic(unittest.TestCase):
    def test_leave_days_friday_evening_to_sunday(self):
        leave, holidays_used, breakdown = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),  # Friday evening
            datetime(2027, 2, 7, 19, 10),  # Sunday evening
            public_holidays={},
        )
        self.assertEqual(leave, 0)
        self.assertEqual(holidays_used, [])
        self.assertEqual([d.kind for d in breakdown], ["free_departure", "weekend", "weekend"])

    def test_leave_days_uses_home_arrival_time_not_dest_departure(self):
        # Departs BGY 07:15 (dest time), arrives VNO 10:45 (home time) -> Monday IS a leave day!
        leave_late, _, breakdown_late = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),  # Fri evening
            datetime(2027, 2, 8, 10, 45),  # Mon 10:45 home arrival
            public_holidays={},
        )
        self.assertEqual(leave_late, 1)
        self.assertEqual(breakdown_late[-1].kind, "leave")

        # Arrives VNO 08:45 (home time) -> Monday is FREE!
        leave_early, _, breakdown_early = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),
            datetime(2027, 2, 8, 8, 45),
            public_holidays={},
        )
        self.assertEqual(leave_early, 0)
        self.assertEqual(breakdown_early[-1].kind, "free_arrival")

    def test_leave_days_public_holidays_and_same_day(self):
        holidays = {date(2027, 3, 11): "Restoration of Independence Day"}
        # Thu 2027-03-11 is a holiday in Lithuania
        leave, used, breakdown = calculate_leave_days(
            datetime(2027, 3, 11, 8, 0),
            datetime(2027, 3, 14, 21, 0),  # Sun
            public_holidays=holidays,
        )
        self.assertEqual(leave, 1)  # Only Friday March 12
        self.assertEqual(used, ["Restoration of Independence Day"])
        self.assertEqual(
            [b.kind for b in breakdown],
            ["holiday", "leave", "weekend", "weekend"],
        )

        # Same-day evening trip = 0 leave, same-day morning trip = 1 leave
        s_eve, _, b_eve = calculate_leave_days(
            datetime(2027, 2, 5, 18, 0), datetime(2027, 2, 5, 23, 0), {}
        )
        self.assertEqual(s_eve, 0)
        self.assertEqual(b_eve[0].kind, "free_departure")

        s_morn, _, b_morn = calculate_leave_days(
            datetime(2027, 2, 5, 10, 0), datetime(2027, 2, 5, 23, 0), {}
        )
        self.assertEqual(s_morn, 1)
        self.assertEqual(b_morn[0].kind, "leave")

    def test_leave_days_custom_cutoffs_disabled(self):
        leave, _, _ = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),
            datetime(2027, 2, 8, 8, 30),
            {},
            free_departure_after=None,
            free_arrival_before=None,
        )
        self.assertEqual(leave, 2)

    def test_timing_metrics_and_penalties_vs_bonuses(self):
        good_out = DailyFare(
            "VNO", "BGY", date(2027, 2, 5),
            datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 35),
            25.0, "EUR",
        )
        good_in = DailyFare(
            "BGY", "VNO", date(2027, 2, 7),
            datetime(2027, 2, 7, 17, 0), datetime(2027, 2, 7, 20, 30),
            30.0, "EUR",
        )
        bad_out = DailyFare(
            "VNO", "BGY", date(2027, 2, 5),
            datetime(2027, 2, 5, 5, 30), datetime(2027, 2, 5, 7, 0),
            25.0, "EUR",
        )
        bad_in = DailyFare(
            "BGY", "VNO", date(2027, 2, 7),
            datetime(2027, 2, 7, 6, 0), datetime(2027, 2, 7, 9, 30),
            30.0, "EUR",
        )
        _, _, usable_good, _, score_good = calculate_timing_metrics(good_out, good_in, 2)
        _, _, _, _, score_bad = calculate_timing_metrics(bad_out, bad_in, 2)

        # Good usable: Feb 5 21:35->22:00 (0.42h) + Feb 6 (14h) + Feb 7 08:00->15:00 (7h) ≈ 21.42h
        self.assertAlmostEqual(usable_good, 21.42, places=1)
        self.assertGreater(score_good, score_bad)

    def test_find_holiday_opportunities_monday_tuesday_thursday_friday(self):
        holidays = {
            date(2027, 3, 29): "Easter Monday",        # Monday
            date(2027, 2, 16): "Independence Day",     # Tuesday
            date(2027, 3, 11): "Restoration Day",      # Thursday
            date(2027, 1, 1): "New Year's Day",        # Friday
        }
        opps = find_holiday_opportunities(date(2026, 12, 28), date(2027, 4, 15), holidays)

        mon_opps = [o for o in opps if o.name == "Easter Monday"]
        self.assertTrue(any(o.start_date == date(2027, 3, 26) and o.end_date == date(2027, 3, 29) and o.leave_days == 0 for o in mon_opps))

        tue_opps = [o for o in opps if o.name == "Independence Day"]
        self.assertTrue(any(o.start_date == date(2027, 2, 12) and o.end_date == date(2027, 2, 16) and o.leave_days == 1 for o in tue_opps))

        thu_opps = [o for o in opps if o.name == "Restoration Day"]
        self.assertTrue(any(o.start_date == date(2027, 3, 11) and o.end_date == date(2027, 3, 14) and o.leave_days == 1 for o in thu_opps))

        fri_opps = [o for o in opps if o.name == "New Year's Day"]
        self.assertTrue(any(o.start_date == date(2026, 12, 31) and o.end_date == date(2027, 1, 3) and o.leave_days == 0 for o in fri_opps))

    def test_open_jaw_search_and_booking_urls(self):
        mock_api = Mock()
        bgy_vno_route = RouteInfo("VNO", "BGY", "Milan Bergamo", "Bergamo", "IT", "Italy")
        bgy_kun_route = RouteInfo("KUN", "BGY", "Milan Bergamo", "Bergamo", "IT", "Italy")

        def get_routes(origin):
            return [bgy_vno_route] if origin == "VNO" else [bgy_kun_route]

        def get_cpd(origin, dest, month):
            if origin == "VNO":
                return (
                    [DailyFare("VNO", "BGY", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 35), 22.0, "EUR")],
                    [DailyFare("BGY", "VNO", date(2027, 2, 8), datetime(2027, 2, 8, 9, 0), datetime(2027, 2, 8, 12, 30), 60.0, "EUR")],
                )
            return (
                [DailyFare("KUN", "BGY", date(2027, 2, 5), datetime(2027, 2, 5, 10, 0), datetime(2027, 2, 5, 11, 35), 55.0, "EUR")],
                [DailyFare("BGY", "KUN", date(2027, 2, 7), datetime(2027, 2, 7, 17, 0), datetime(2027, 2, 7, 20, 30), 18.0, "EUR")],
            )

        mock_api.get_routes.side_effect = get_routes
        mock_api.get_round_trip_cheapest_per_day.side_effect = get_cpd

        finder = FlightFinder(currency="EUR", api=mock_api, max_workers=2)
        trips, _ = finder.search(
            origins=["VNO", "KUN"],
            start_date=date(2027, 2, 1),
            end_date=date(2027, 2, 28),
            min_nights=2,
            max_nights=5,
            allow_open_jaw=True,
            holiday_country="",
            sort_by="overall",
        )
        self.assertEqual(len(trips), 4)
        best = trips[0]
        # Best should be open-jaw VNO -> BGY (Fri eve 22€) + BGY -> KUN (Sun eve 18€) = 40€, 0 leave!
        self.assertTrue(best.is_open_jaw)
        self.assertEqual(best.outbound.origin, "VNO")
        self.assertEqual(best.inbound.destination, "KUN")
        self.assertEqual(best.total_price, 40.0)
        self.assertEqual(best.leave_days, 0)
        self.assertEqual(len(best.booking_urls), 2)
        self.assertIn("isReturn=false", best.booking_urls[0])
        self.assertIn("isReturn=false", best.booking_urls[1])

        # Verify standard round-trip URL
        rt_urls = build_ryanair_booking_urls(
            DailyFare("VNO", "BGY", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 35), 22.0, "EUR"),
            DailyFare("BGY", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 17, 0), datetime(2027, 2, 7, 20, 30), 25.0, "EUR"),
        )
        self.assertEqual(len(rt_urls), 1)
        self.assertIn("isReturn=true", rt_urls[0])

        # Disabling open-jaw should yield only standard round trips
        rt_only, _ = finder.search(
            origins=["VNO", "KUN"],
            start_date=date(2027, 2, 1),
            end_date=date(2027, 2, 28),
            min_nights=2,
            max_nights=5,
            allow_open_jaw=False,
            holiday_country="",
        )
        self.assertTrue(all(not t.is_open_jaw for t in rt_only))

    def test_score_trip_zero_leave_beats_worse_price_and_leave(self):
        route = RouteInfo("VNO", "BCN", "Barcelona", "Barcelona", "ES", "Spain")
        cheap_zero = score_trip(
            DailyFare("VNO", "BCN", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 21, 30), 30.0, "EUR"),
            DailyFare("BCN", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 18, 0), datetime(2027, 2, 7, 22, 20), 30.0, "EUR"),
            route,
            {},
        )
        costly_leave = score_trip(
            DailyFare("VNO", "BCN", date(2027, 2, 5), datetime(2027, 2, 5, 10, 0), datetime(2027, 2, 5, 12, 30), 100.0, "EUR"),
            DailyFare("BCN", "VNO", date(2027, 2, 8), datetime(2027, 2, 8, 10, 0), datetime(2027, 2, 8, 14, 20), 100.0, "EUR"),
            route,
            {},
        )
        self.assertEqual(cheap_zero.leave_days, 0)
        self.assertEqual(costly_leave.leave_days, 2)
        self.assertGreater(cheap_zero.overall_score, costly_leave.overall_score)


if __name__ == "__main__":
    unittest.main()
