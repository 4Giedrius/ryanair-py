import unittest
from datetime import date, datetime, time
from unittest.mock import Mock

from flight_finder import (
    FlightFinder,
    build_booking_links,
    build_ryanair_booking_urls,
    calculate_leave_days,
    calculate_timing_metrics,
    expand_airline_codes,
    find_holiday_opportunities,
    get_metro_info,
    parse_kiwi_itineraries,
    parse_kiwi_oneway_itineraries,
    rate_price,
    score_trip,
)
from ryanair.types import DailyFare, RouteInfo


class TestFlightFinderLogic(unittest.TestCase):
    def test_leave_days_friday_evening_to_sunday(self):
        leave, holidays_used, breakdown = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),
            datetime(2027, 2, 7, 19, 10),
            public_holidays={},
        )
        self.assertEqual(leave, 0)
        self.assertEqual(holidays_used, [])
        self.assertEqual([d.kind for d in breakdown], ["free_departure", "weekend", "weekend"])

    def test_leave_days_uses_home_arrival_time_not_dest_departure(self):
        leave_late, _, breakdown_late = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),
            datetime(2027, 2, 8, 10, 45),
            public_holidays={},
        )
        self.assertEqual(leave_late, 1)
        self.assertEqual(breakdown_late[-1].kind, "leave")

        leave_early, _, breakdown_early = calculate_leave_days(
            datetime(2027, 2, 5, 20, 45),
            datetime(2027, 2, 8, 8, 45),
            public_holidays={},
        )
        self.assertEqual(leave_early, 0)
        self.assertEqual(breakdown_early[-1].kind, "free_arrival")

    def test_leave_days_public_holidays_and_same_day(self):
        holidays = {date(2027, 3, 11): "Restoration of Independence Day"}
        leave, used, breakdown = calculate_leave_days(
            datetime(2027, 3, 11, 8, 0),
            datetime(2027, 3, 14, 21, 0),
            public_holidays=holidays,
        )
        self.assertEqual(leave, 1)
        self.assertEqual(used, ["Restoration of Independence Day"])
        self.assertEqual(
            [b.kind for b in breakdown],
            ["holiday", "leave", "weekend", "weekend"],
        )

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

        self.assertAlmostEqual(usable_good, 21.42, places=1)
        self.assertGreater(score_good, score_bad)

    def test_find_holiday_opportunities_monday_tuesday_thursday_friday(self):
        holidays = {
            date(2027, 3, 29): "Easter Monday",
            date(2027, 2, 16): "Independence Day",
            date(2027, 3, 11): "Restoration Day",
            date(2027, 1, 1): "New Year's Day",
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
        self.assertTrue(best.is_open_jaw)
        self.assertEqual(best.outbound.origin, "VNO")
        self.assertEqual(best.inbound.destination, "KUN")
        self.assertEqual(best.total_price, 40.0)
        self.assertEqual(best.leave_days, 0)
        self.assertEqual(len(best.booking_urls), 2)
        self.assertIn("isReturn=false", best.booking_urls[0])
        self.assertIn("isReturn=false", best.booking_urls[1])

        rt_urls = build_ryanair_booking_urls(
            DailyFare("VNO", "BGY", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 35), 22.0, "EUR"),
            DailyFare("BGY", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 17, 0), datetime(2027, 2, 7, 20, 30), 25.0, "EUR"),
        )
        self.assertEqual(len(rt_urls), 1)
        self.assertIn("isReturn=true", rt_urls[0])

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

    def test_kiwi_parsing_mixed_airline_and_booking_links(self):
        payload = {
            "data": {
                "returnItineraries": {
                    "__typename": "Itineraries",
                    "itineraries": [
                        {
                            "price": {"amount": "67"},
                            "bookingOptions": {
                                "edges": [{"node": {"bookingUrl": "/en/booking/?token=abc"}}]
                            },
                            "outbound": {
                                "sectorSegments": [
                                    {
                                        "segment": {
                                            "code": "1913",
                                            "carrier": {"code": "W6", "name": "Wizz Air"},
                                            "source": {
                                                "station": {"code": "VNO", "name": "Vilnius"},
                                                "localTime": "2027-02-05T18:00:00",
                                            },
                                            "destination": {
                                                "station": {
                                                    "code": "BCN",
                                                    "name": "Barcelona El Prat",
                                                    "city": {
                                                        "name": "Barcelona",
                                                        "country": {"code": "ES", "name": "Spain"},
                                                    },
                                                },
                                                "localTime": "2027-02-05T20:35:00",
                                            },
                                        }
                                    }
                                ]
                            },
                            "inbound": {
                                "sectorSegments": [
                                    {
                                        "segment": {
                                            "code": "1914",
                                            "carrier": {"code": "W6", "name": "Wizz Air"},
                                            "source": {
                                                "station": {"code": "BCN", "name": "Barcelona El Prat"},
                                                "localTime": "2027-02-07T18:30:00",
                                            },
                                            "destination": {
                                                "station": {"code": "VNO", "name": "Vilnius"},
                                                "localTime": "2027-02-07T23:00:00",
                                            },
                                        }
                                    }
                                ]
                            },
                        },
                        {
                            "price": {"amount": "152"},
                            "bookingOptions": {
                                "edges": [{"node": {"bookingUrl": "/en/booking/?token=mix"}}]
                            },
                            "outbound": {
                                "sectorSegments": [
                                    {
                                        "segment": {
                                            "code": "961",
                                            "carrier": {"code": "BT", "name": "airBaltic"},
                                            "source": {
                                                "station": {"code": "VNO", "name": "Vilnius"},
                                                "localTime": "2027-02-05T19:00:00",
                                            },
                                            "destination": {
                                                "station": {
                                                    "code": "AMS",
                                                    "name": "Amsterdam Schiphol",
                                                    "city": {
                                                        "name": "Amsterdam",
                                                        "country": {"code": "NL", "name": "Netherlands"},
                                                    },
                                                },
                                                "localTime": "2027-02-05T20:30:00",
                                            },
                                        }
                                    }
                                ]
                            },
                            "inbound": {
                                "sectorSegments": [
                                    {
                                        "segment": {
                                            "code": "2212",
                                            "carrier": {"code": "W6", "name": "Wizz Air"},
                                            "source": {
                                                "station": {"code": "AMS", "name": "Amsterdam Schiphol"},
                                                "localTime": "2027-02-07T18:00:00",
                                            },
                                            "destination": {
                                                "station": {"code": "VNO", "name": "Vilnius"},
                                                "localTime": "2027-02-07T21:25:00",
                                            },
                                        }
                                    }
                                ]
                            },
                        },
                    ],
                }
            }
        }
        parsed = parse_kiwi_itineraries(payload, "EUR")
        self.assertEqual(len(parsed), 2)

        wizz_out, wizz_in, wizz_route, wizz_price, wizz_url = parsed[0]
        self.assertIsNone(wizz_out.price)
        self.assertEqual(wizz_out.carrier_code, "W6")
        self.assertEqual(wizz_out.flight_number, "W6 1913")
        wizz_trip = score_trip(
            wizz_out, wizz_in, wizz_route, {},
            total_price_override=wizz_price, source="kiwi", provider_booking_url=wizz_url,
        )
        self.assertEqual(wizz_trip.total_price, 67.0)
        self.assertFalse(wizz_trip.is_mixed_airline)
        self.assertEqual(len(wizz_trip.booking_links), 1)
        self.assertEqual(wizz_trip.booking_links[0][0], "Book on Wizz Air")
        self.assertIn("wizzair.com", wizz_trip.booking_links[0][1])
        self.assertTrue(all("kiwi.com" not in u for _, u in wizz_trip.booking_links))

        mix_out, mix_in, mix_route, mix_price, mix_url = parsed[1]
        mix_trip = score_trip(
            mix_out, mix_in, mix_route, {},
            total_price_override=mix_price, source="kiwi", provider_booking_url=mix_url,
        )
        self.assertTrue(mix_trip.is_mixed_airline)
        self.assertEqual(mix_trip.outbound_carrier_code, "BT")
        self.assertEqual(mix_trip.inbound_carrier_code, "W6")
        self.assertEqual(len(mix_trip.booking_links), 2)
        self.assertEqual(mix_trip.booking_links[0][0], "Book Out (airBaltic)")
        self.assertIn("airbaltic.com", mix_trip.booking_links[0][1])
        self.assertEqual(mix_trip.booking_links[1][0], "Book Back (Wizz Air)")
        self.assertIn("wizzair.com", mix_trip.booking_links[1][1])
        self.assertTrue(all("kiwi.com" not in u for _, u in mix_trip.booking_links))

        # Direct links for airBaltic / Norwegian / easyJet and Google Flights for other carriers
        bt_links = build_booking_links(
            DailyFare("VNO", "RIX", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 0), None, "EUR", "BT", "airBaltic"),
            DailyFare("RIX", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 19, 0), datetime(2027, 2, 7, 20, 0), None, "EUR", "BT", "airBaltic"),
            "/en/booking/?token=bt",
        )
        self.assertEqual(len(bt_links), 1)
        self.assertEqual(bt_links[0][0], "Book on airBaltic")
        dy_links = build_booking_links(
            DailyFare("VNO", "OSL", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 0), None, "EUR", "DY", "Norwegian"),
            DailyFare("OSL", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 19, 0), datetime(2027, 2, 7, 20, 0), None, "EUR", "D8", "Norwegian"),
        )
        self.assertEqual(dy_links[0][0], "Book on Norwegian")
        ej_links = build_booking_links(
            DailyFare("LTN", "BCN", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 22, 0), None, "EUR", "U2", "easyJet"),
            DailyFare("BCN", "LTN", date(2027, 2, 7), datetime(2027, 2, 7, 19, 0), datetime(2027, 2, 7, 20, 0), None, "EUR", "U2", "easyJet"),
        )
        self.assertEqual(ej_links[0][0], "Book on easyJet")
        sk_links = build_booking_links(
            DailyFare("VNO", "CPH", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 0), None, "EUR", "SK", "SAS"),
            DailyFare("CPH", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 19, 0), datetime(2027, 2, 7, 22, 0), None, "EUR", "SK", "SAS"),
            "/en/booking/?token=sk",
        )
        self.assertEqual(len(sk_links), 1)
        self.assertEqual(sk_links[0][0], "Google Flights")
        self.assertIn("google.com/travel/flights", sk_links[0][1])
        self.assertNotIn("kiwi.com", sk_links[0][1])

    def test_airline_alias_expansion_and_mixed_filtering(self):
        self.assertEqual(expand_airline_codes(["wizzair"]), {"W6", "W4", "W9"})
        self.assertEqual(expand_airline_codes(["airbaltic", "norwegian"]), {"BT", "DY", "D8"})

        mock_api = Mock()
        mock_api.get_routes.return_value = []
        mock_kiwi = Mock()
        mock_kiwi.search_country.return_value = [
            (
                DailyFare("VNO", "BCN", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 21, 35), None, "EUR", "W6", "Wizz Air"),
                DailyFare("BCN", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 18, 0), datetime(2027, 2, 7, 22, 25), None, "EUR", "W6", "Wizz Air"),
                RouteInfo("VNO", "BCN", "Barcelona", "Barcelona", "ES", "Spain"),
                72.0,
                "/en/booking/?token=w6-dup-high",
            ),
            (
                DailyFare("VNO", "BCN", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 21, 35), None, "EUR", "W6", "Wizz Air"),
                DailyFare("BCN", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 18, 0), datetime(2027, 2, 7, 22, 25), None, "EUR", "W6", "Wizz Air"),
                RouteInfo("VNO", "BCN", "Barcelona", "Barcelona", "ES", "Spain"),
                67.0,
                "/en/booking/?token=w6-dup-low",
            ),
            (
                DailyFare("VNO", "AMS", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 30), None, "EUR", "BT", "airBaltic"),
                DailyFare("AMS", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 18, 0), datetime(2027, 2, 7, 21, 25), None, "EUR", "W6", "Wizz Air"),
                RouteInfo("VNO", "AMS", "Amsterdam", "Amsterdam", "NL", "Netherlands"),
                152.0,
                "/en/booking/?token=mix",
            ),
        ]

        finder = FlightFinder(currency="EUR", api=mock_api, kiwi_client=mock_kiwi, max_workers=2)
        all_trips, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["ES", "NL"], holiday_country="",
        )
        # Deduplicated identical W6 flight keeping lower 67.0 price!
        bcn_trips = [t for t in all_trips if t.outbound.destination == "BCN"]
        self.assertEqual(len(bcn_trips), 1)
        self.assertEqual(bcn_trips[0].total_price, 67.0)

        wizz_only, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["ES", "NL"], holiday_country="",
            airlines=["wizzair"],
        )
        self.assertEqual(len(wizz_only), 1)
        self.assertEqual(wizz_only[0].outbound_carrier_code, "W6")

        mixed_only, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["ES", "NL"], holiday_country="",
            airlines=["mixed"],
        )
        self.assertEqual(len(mixed_only), 1)
        self.assertTrue(mixed_only[0].is_mixed_airline)

    def test_cross_airline_metro_pairing_and_price_rating(self):
        self.assertEqual(get_metro_info("BGY", "Bergamo"), ("MILAN", "Milan"))
        self.assertEqual(get_metro_info("MXP", "Milan Malpensa"), ("MILAN", "Milan"))
        self.assertEqual(get_metro_info("STN", "London Stansted"), ("LONDON", "London"))
        self.assertEqual(get_metro_info("LTN", "London Luton"), ("LONDON", "London"))

        # Test Kiwi one-way parser including GPS coordinates
        ow_payload = {
            "data": {
                "onewayItineraries": {
                    "__typename": "Itineraries",
                    "itineraries": [
                        {
                            "price": {"amount": "24"},
                            "sector": {
                                "sectorSegments": [
                                    {
                                        "segment": {
                                            "code": "2211",
                                            "carrier": {"code": "W6", "name": "Wizz Air"},
                                            "source": {
                                                "station": {
                                                    "code": "MXP",
                                                    "name": "Milan Malpensa",
                                                    "gps": {"lat": 45.63, "lng": 8.72},
                                                    "city": {"name": "Milan", "country": {"code": "IT", "name": "Italy"}},
                                                },
                                                "localTime": "2027-02-07T18:00:00",
                                            },
                                            "destination": {
                                                "station": {"code": "VNO", "name": "Vilnius"},
                                                "localTime": "2027-02-07T21:45:00",
                                            },
                                        }
                                    }
                                ]
                            },
                        }
                    ],
                }
            }
        }
        in_legs = parse_kiwi_oneway_itineraries(ow_payload, "EUR", direction="inbound")
        self.assertEqual(len(in_legs), 1)
        wizz_in_fare, wizz_in_route = in_legs[0]
        self.assertEqual(wizz_in_fare.price, 24.0)
        self.assertEqual(wizz_in_route.destination, "MXP")
        self.assertAlmostEqual(wizz_in_route.latitude, 45.63, places=2)

        # Pair Ryanair VNO->BGY outbound with Wizz Air MXP->VNO inbound across Milan metro!
        mock_api = Mock()
        bgy_route = RouteInfo("VNO", "BGY", "Milan Bergamo", "Bergamo", "IT", "Italy")
        mock_api.get_routes.return_value = [bgy_route]
        mock_api.get_round_trip_cheapest_per_day.return_value = (
            [DailyFare("VNO", "BGY", date(2027, 2, 5), datetime(2027, 2, 5, 19, 0), datetime(2027, 2, 5, 20, 35), 22.0, "EUR")],
            [DailyFare("BGY", "VNO", date(2027, 2, 7), datetime(2027, 2, 7, 10, 0), datetime(2027, 2, 7, 13, 30), 80.0, "EUR")],
        )

        mock_kiwi = Mock()
        mock_kiwi.supports_oneway = True
        mock_kiwi.search_country_oneway.side_effect = lambda origins, cc, s, e, direction, *args: (
            [] if direction == "outbound" else in_legs
        )

        finder = FlightFinder(currency="EUR", api=mock_api, kiwi_client=mock_kiwi, max_workers=2)
        trips, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["IT"], holiday_country="",
            allow_cross_airline=True, allow_metro_pairing=True,
        )
        self.assertEqual(len(trips), 2)
        best = trips[0]
        self.assertTrue(best.is_mixed_airline)
        self.assertTrue(best.is_dest_airport_swap)
        self.assertEqual(best.metro_key, "MILAN")
        self.assertEqual(best.total_price, 46.0)
        self.assertEqual(best.booking_links[0][0], "Book Out (Ryanair)")
        self.assertEqual(best.booking_links[1][0], "Book Back (Wizz Air)")
        self.assertTrue(all("kiwi.com" not in u for _, u in best.booking_links))

        # Turning off cross-airline or metro pairing excludes the FR/W6 BGY/MXP combo
        no_cross, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["IT"], holiday_country="",
            allow_cross_airline=False, allow_metro_pairing=True,
        )
        self.assertEqual(len(no_cross), 1)
        self.assertFalse(no_cross[0].is_mixed_airline)

        no_metro, _ = finder.search(
            origins=["VNO"], start_date=date(2027, 2, 1), end_date=date(2027, 2, 28),
            min_nights=2, max_nights=5, destinations=["IT"], holiday_country="",
            allow_cross_airline=True, allow_metro_pairing=False,
        )
        self.assertEqual(len(no_metro), 1)
        self.assertFalse(no_metro[0].is_dest_airport_swap)

        # Price rating percentiles
        self.assertEqual(rate_price(50, [40, 50, 60]).verdict, "unknown")
        samples = [30, 40, 50, 60, 70, 80, 90, 100]
        self.assertEqual(rate_price(25, samples).verdict, "great")
        self.assertEqual(rate_price(45, samples).verdict, "good")
        self.assertEqual(rate_price(65, samples).verdict, "typical")
        self.assertEqual(rate_price(95, samples).verdict, "expensive")


if __name__ == "__main__":
    unittest.main()
