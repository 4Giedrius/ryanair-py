#!/usr/bin/env python3
"""
Fast, timezone-accurate multi-airline flight optimizer.

Combines:
  1. Ryanair direct public route catalog + monthly `cheapestPerDay` calendar
     (full outbound + inbound local timestamps in 1 call per route-month).
  2. Kiwi.com public GraphQL endpoint (`api.skypicker.com/umbrella/v2/graphql`)
     for direct flights across Wizz Air, airBaltic, Norwegian, easyJet, Vueling,
     Transavia, SAS, Finnair, Swiss, Austrian, Turkish, mixed-airline trips, etc.

Exhaustively pairs and scores every valid round-trip and open-jaw itinerary across:
  - Total price & price per usable destination day
  - Exact leave days required (home-airport local times + dynamic public holidays)
  - Timing quality (waking hours on the ground + red-eye / overnight penalties)
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import logging
import sqlite3
import sys
import threading
import time as time_module
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Dict, List, Optional, Sequence, Set, Tuple
from urllib.parse import quote

import requests

try:
    import holidays as holidays_lib
except ImportError:  # pragma: no cover - optional fallback when holidays isn't installed
    holidays_lib = None

from ryanair import DailyFare, DayBreakdown, RouteInfo, Ryanair, ScoredTrip
from ryanair.types import PriceRating

logger = logging.getLogger("flight_finder")

WARM_COUNTRIES: Set[str] = {
    "ES", "PT", "IT", "GR", "CY", "MT", "HR", "ME", "AL", "BG", "MA", "TR", "JO", "IL",
}
EUROPEAN_SEARCH_COUNTRIES: List[str] = [
    "ES", "IT", "GB", "DE", "FR", "NL", "NO", "SE", "DK", "PL",
    "GR", "PT", "CY", "AT", "CH", "BE", "IE", "LV", "EE", "FI",
    "HR", "BG", "CZ", "HU", "RO", "MT", "TR", "GE", "AL", "ME",
]
SOUTHERN_FRANCE_AIRPORTS: Set[str] = {
    "NCE", "MRS", "TLS", "MPL", "CCF", "PGF", "BIA", "AJA", "BZR", "FNI",
}
ISLAND_AIRPORTS: Set[str] = {
    "PMI", "IBZ", "MAH", "LPA", "TFS", "TFN", "ACE", "FUE", "SPC",
    "CTA", "PMO", "TPS", "CAG", "OLB", "AHO", "SUF", "REG",
    "HER", "CHQ", "RHO", "CFU", "ZTH", "KGS", "JTR", "JMK", "SKG",
    "LCA", "PFO", "MLA", "FNC", "PDL", "TER", "BIA", "AJA",
}
CITY_BREAK_AIRPORTS: Set[str] = {
    "BCN", "MAD", "SVQ", "VLC", "AGP", "LIS", "OPO", "FCO", "CIA", "MXP", "BGY",
    "VCE", "TSF", "BLQ", "PSA", "NAP", "VIE", "PRG", "BUD", "KRK", "GDN", "WAW",
    "WMI", "WRO", "BER", "CGN", "HHN", "NRN", "NUE", "DUB", "STN", "LTN", "MAN",
    "EDI", "BRS", "LPL", "BHX", "BVA", "CRL", "EIN", "CPH", "BLL", "ARN", "OSL",
    "TRF", "GOT", "HEL", "ATH", "MLA", "SOF", "OTP", "ZAG", "DBV", "SPU", "ZAD",
    "TIA", "TGD", "RIX", "TLL", "AMS", "CDG", "ZRH", "GVA", "BRU", "IST", "DTM",
    "NCE", "KUT",
}

AIRLINE_ALIASES: Dict[str, Set[str]] = {
    "ryanair": {"FR", "RK", "RR", "LW"},
    "wizz": {"W6", "W4", "W9"},
    "wizzair": {"W6", "W4", "W9"},
    "airbaltic": {"BT"},
    "norwegian": {"DY", "D8"},
    "easyjet": {"U2", "EC", "DS"},
    "vueling": {"VY"},
    "transavia": {"HV", "TO"},
    "sas": {"SK"},
    "lot": {"LO"},
    "finnair": {"AY"},
    "eurowings": {"EW"},
    "turkish": {"TK"},
    "pegasus": {"PC"},
    "swiss": {"LX"},
    "austrian": {"OS"},
    "brussels": {"SN"},
    "lufthansa": {"LH"},
}

WEIGHT_PRESETS: Dict[str, Tuple[float, float, float]] = {
    "balanced": (0.38, 0.37, 0.25),
    "budget": (0.62, 0.23, 0.15),
    "leave": (0.22, 0.58, 0.20),
    "timing": (0.22, 0.23, 0.55),
}

METRO_AREAS: Dict[str, Tuple[str, Set[str]]] = {
    "MILAN": ("Milan", {"MXP", "BGY", "LIN"}),
    "LONDON": ("London", {"STN", "LTN", "LGW", "LHR", "LCY", "SEN"}),
    "ROME": ("Rome", {"FCO", "CIA"}),
    "PARIS": ("Paris", {"CDG", "ORY", "BVA"}),
    "BRUSSELS": ("Brussels", {"BRU", "CRL"}),
    "STOCKHOLM": ("Stockholm", {"ARN", "NYO", "BMA", "VST"}),
    "OSLO": ("Oslo", {"OSL", "TRF"}),
    "WARSAW": ("Warsaw", {"WAW", "WMI", "RDO"}),
    "VENICE": ("Venice", {"VCE", "TSF"}),
    "BARCELONA": ("Barcelona", {"BCN", "GRO", "REU"}),
    "FRANKFURT": ("Frankfurt", {"FRA", "HHN"}),
    "DUSSELDORF": ("Düsseldorf", {"DUS", "NRN", "CGN"}),
    "TENERIFE": ("Tenerife", {"TFS", "TFN"}),
    "GLASGOW": ("Glasgow", {"GLA", "PIK"}),
    "BELFAST": ("Belfast", {"BFS", "BHD"}),
    "BUCHAREST": ("Bucharest", {"OTP", "BBU"}),
    "ISTANBUL": ("Istanbul", {"IST", "SAW"}),
}
_AIRPORT_TO_METRO: Dict[str, Tuple[str, str]] = {
    code: (metro_key, metro_name)
    for metro_key, (metro_name, codes) in METRO_AREAS.items()
    for code in codes
}


def get_metro_info(iata_code: str, fallback_city: str = "") -> Tuple[str, str]:
    code = (iata_code or "").upper()
    if code in _AIRPORT_TO_METRO:
        return _AIRPORT_TO_METRO[code]
    return code, (fallback_city or code)


def _percentile(sorted_vals: Sequence[float], p: float) -> float:
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = (len(sorted_vals) - 1) * p
    lo = int(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def rate_price(price: float, comparable_prices: Sequence[float]) -> PriceRating:
    """Rate a fare against comparable route prices (minimum 6 samples)."""
    vals = sorted(float(p) for p in comparable_prices if p is not None and p > 0)
    if len(vals) < 6:
        return PriceRating(
            verdict="unknown",
            cheaper_than=0,
            delta_pct=0,
            median=round(_percentile(vals, 0.5), 2) if vals else None,
            sample_count=len(vals),
        )
    median = _percentile(vals, 0.5)
    p75 = _percentile(vals, 0.75)
    cheaper_than = int(round(100.0 * sum(1 for v in vals if v > price) / len(vals)))
    delta_pct = int(round(((price - median) / median) * 100.0)) if median > 0 else 0
    if cheaper_than >= 80:
        verdict = "great"
    elif cheaper_than >= 55:
        verdict = "good"
    elif price > p75:
        verdict = "expensive"
    else:
        verdict = "typical"
    return PriceRating(
        verdict=verdict,
        cheaper_than=cheaper_than,
        delta_pct=delta_pct,
        median=round(median, 2),
        sample_count=len(vals),
    )


KIWI_ONEWAY_URL = (
    "https://api.skypicker.com/umbrella/v2/graphql?featureName=SearchOneWayItinerariesQuery"
)
KIWI_ONEWAY_QUERY = """
query SearchOneWayItinerariesQuery($search: SearchOnewayInput!, $filter: ItinerariesFilterInput, $options: ItinerariesOptionsInput) {
  onewayItineraries(search: $search, filter: $filter, options: $options) {
    __typename
    ... on AppError { error: message }
    ... on Itineraries {
      itineraries {
        ... on ItineraryOneWay {
          price { amount }
          sector {
            sectorSegments {
              segment {
                code
                carrier { code name }
                source {
                  station { code name gps { lat lng } city { name country { code name } } }
                  localTime
                }
                destination {
                  station { code name gps { lat lng } city { name country { code name } } }
                  localTime
                }
              }
            }
          }
        }
      }
    }
  }
}
"""

KIWI_GRAPHQL_URL = (
    "https://api.skypicker.com/umbrella/v2/graphql?featureName=SearchReturnItinerariesQuery"
)
KIWI_RETURN_QUERY = """
query SearchReturnItinerariesQuery($search: SearchReturnInput!, $filter: ItinerariesFilterInput, $options: ItinerariesOptionsInput) {
  returnItineraries(search: $search, filter: $filter, options: $options) {
    __typename
    ... on AppError { error: message }
    ... on Itineraries {
      itineraries {
        ... on ItineraryReturn {
          price { amount }
          bookingOptions {
            edges {
              node {
                bookingUrl
              }
            }
          }
          outbound {
            sectorSegments {
              segment {
                code
                carrier { code name }
                source {
                  station { code name city { name country { code name } } }
                  localTime
                }
                destination {
                  station { code name city { name country { code name } } }
                  localTime
                }
              }
            }
          }
          inbound {
            sectorSegments {
              segment {
                code
                carrier { code name }
                source {
                  station { code name }
                  localTime
                }
                destination {
                  station { code name }
                  localTime
                }
              }
            }
          }
        }
      }
    }
  }
}
"""

ProviderRoundTrip = Tuple[DailyFare, DailyFare, RouteInfo, float, str]


@dataclass(frozen=True)
class HolidayOpportunity:
    name: str
    holidays: List[Tuple[date, str]]
    start_date: date
    end_date: date
    nights: int
    total_days: int
    leave_days: int
    efficiency_ratio: float
    note: str


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, value))


def expand_airline_codes(airlines: Optional[Sequence[str]]) -> Optional[Set[str]]:
    """Expand friendly names/aliases (e.g. 'wizzair', 'airbaltic') to IATA carrier codes."""
    if not airlines:
        return None
    expanded: Set[str] = set()
    for raw in airlines:
        token = raw.strip()
        if not token:
            continue
        low = token.lower()
        if low in AIRLINE_ALIASES:
            expanded.update(AIRLINE_ALIASES[low])
        elif low == "mixed":
            expanded.add("MIXED")
        else:
            expanded.add(token.upper())
    return expanded or None


def get_public_holidays(
    country_code: str, start_date: date, end_date: date
) -> Dict[date, str]:
    """Return {date: holiday_name} for the given country across the date span."""
    if not country_code or holidays_lib is None:
        return {}
    years = list(range(start_date.year, end_date.year + 1))
    try:
        cal = holidays_lib.country_holidays(country_code.upper(), years=years)
    except Exception as exc:
        logger.warning("Could not load holidays for %s: %s", country_code, exc)
        return {}
    return {
        d: str(name)
        for d, name in cal.items()
        if start_date - timedelta(days=7) <= d <= end_date + timedelta(days=7)
    }


def calculate_leave_days(
    outbound_departure: datetime,
    inbound_arrival: datetime,
    public_holidays: Dict[date, str],
    free_departure_after: Optional[time] = time(17, 0),
    free_arrival_before: Optional[time] = time(9, 0),
) -> Tuple[int, List[str], List[DayBreakdown]]:
    """
    Calculate work/leave days required using HOME-airport local times:
      - outbound_departure: departure timestamp at origin airport (home local time)
      - inbound_arrival: arrival timestamp at return airport (home local time)
    """
    first_day = outbound_departure.date()
    last_day = inbound_arrival.date()
    if last_day < first_day:
        return 0, [], []

    leave_days = 0
    holidays_used: List[str] = []
    breakdown: List[DayBreakdown] = []

    current = first_day
    while current <= last_day:
        holiday_name = public_holidays.get(current)
        if current.weekday() >= 5:
            breakdown.append(DayBreakdown(current, "weekend", holiday_name))
        elif holiday_name is not None:
            breakdown.append(DayBreakdown(current, "holiday", holiday_name))
            holidays_used.append(holiday_name)
        elif first_day == last_day:
            if (
                free_departure_after is not None
                and outbound_departure.time() >= free_departure_after
            ):
                breakdown.append(DayBreakdown(current, "free_departure"))
            else:
                leave_days += 1
                breakdown.append(DayBreakdown(current, "leave"))
        elif (
            current == first_day
            and free_departure_after is not None
            and outbound_departure.time() >= free_departure_after
        ):
            breakdown.append(DayBreakdown(current, "free_departure"))
        elif (
            current == last_day
            and free_arrival_before is not None
            and inbound_arrival.time() < free_arrival_before
        ):
            breakdown.append(DayBreakdown(current, "free_arrival"))
        else:
            leave_days += 1
            breakdown.append(DayBreakdown(current, "leave"))
        current += timedelta(days=1)

    return leave_days, holidays_used, breakdown


def calculate_timing_metrics(
    outbound: DailyFare,
    inbound: DailyFare,
    nights: int,
) -> Tuple[float, float, float, float, float]:
    """
    Return (total_away_hours, destination_hours, usable_dest_hours,
            usable_dest_days, timing_score).
    """
    total_away_hours = max(
        0.0, (inbound.arrival_time - outbound.departure_time).total_seconds() / 3600.0
    )
    destination_hours = max(
        0.0, (inbound.departure_time - outbound.arrival_time).total_seconds() / 3600.0
    )

    usable_start = outbound.arrival_time + timedelta(hours=1)
    usable_end = inbound.departure_time - timedelta(hours=2)
    usable_dest_hours = 0.0
    if usable_end > usable_start:
        cur = usable_start.date()
        end_day = usable_end.date()
        while cur <= end_day:
            win_start = datetime.combine(cur, time(8, 0))
            win_end = datetime.combine(cur, time(22, 0))
            ov_start = max(usable_start, win_start)
            ov_end = min(usable_end, win_end)
            if ov_end > ov_start:
                usable_dest_hours += (ov_end - ov_start).total_seconds() / 3600.0
            cur += timedelta(days=1)

    usable_dest_days = usable_dest_hours / 14.0

    expected_hours = max(1.0, (nights + 0.5) * 11.5)
    base = min(100.0, (usable_dest_hours / expected_hours) * 82.0 + 15.0)
    score = base

    out_dep_t = outbound.departure_time.time()
    out_arr_t = outbound.arrival_time.time()
    in_dep_t = inbound.departure_time.time()
    in_arr_t = inbound.arrival_time.time()

    if out_dep_t < time(6, 0):
        score -= 18.0
    elif out_dep_t < time(6, 45):
        score -= 8.0

    if out_arr_t >= time(23, 30) or out_arr_t < time(5, 0):
        score -= 12.0

    if in_dep_t < time(6, 30):
        score -= 18.0
    elif in_dep_t < time(7, 30):
        score -= 8.0

    if time(0, 30) <= in_arr_t < time(4, 30):
        score -= 12.0

    if outbound.departure_time.weekday() < 5 and time(17, 30) <= out_dep_t <= time(21, 30):
        score += 8.0
    if inbound.arrival_time.weekday() == 6 and time(15, 0) <= in_arr_t <= time(22, 30):
        score += 8.0

    timing_score = round(_clamp(score), 1)
    return (
        round(total_away_hours, 2),
        round(destination_hours, 2),
        round(usable_dest_hours, 2),
        round(usable_dest_days, 2),
        timing_score,
    )


def build_ryanair_booking_urls(outbound: DailyFare, inbound: DailyFare) -> List[str]:
    base = "https://www.ryanair.com/ie/en/trip/flights/select"
    if outbound.origin == inbound.destination and outbound.destination == inbound.origin:
        return [
            f"{base}?adults=1&teens=0&children=0&infants=0"
            f"&dateOut={outbound.day.isoformat()}&dateIn={inbound.day.isoformat()}"
            f"&isConnectedFlight=false&discount=0&promoCode=&isReturn=true"
            f"&originIata={outbound.origin}&destinationIata={outbound.destination}"
        ]
    return [
        f"{base}?adults=1&teens=0&children=0&infants=0"
        f"&dateOut={outbound.day.isoformat()}&isConnectedFlight=false&discount=0"
        f"&promoCode=&isReturn=false&originIata={outbound.origin}"
        f"&destinationIata={outbound.destination}",
        f"{base}?adults=1&teens=0&children=0&infants=0"
        f"&dateOut={inbound.day.isoformat()}&isConnectedFlight=false&discount=0"
        f"&promoCode=&isReturn=false&originIata={inbound.origin}"
        f"&destinationIata={inbound.destination}",
    ]


def _google_flights_url(
    origin: str,
    destination: str,
    out_day: date,
    currency: str,
    in_day: Optional[date] = None,
) -> str:
    cur = (currency or "EUR").upper()
    if in_day is None:
        q = f"Flights from {origin} to {destination} on {out_day.isoformat()} one way"
    else:
        q = (
            f"Flights from {origin} to {destination} on {out_day.isoformat()} "
            f"returning {in_day.isoformat()}"
        )
    return f"https://www.google.com/travel/flights?hl=en&curr={cur}&q={quote(q)}"


def _airline_group_key(carrier_code: str) -> str:
    c = (carrier_code or "FR").upper()
    for group in ("ryanair", "wizz", "airbaltic", "norwegian", "easyjet"):
        if c in AIRLINE_ALIASES[group]:
            return group
    return c.lower()


def _one_way_booking_link(leg: DailyFare, direction: str) -> Tuple[str, str]:
    group = _airline_group_key(leg.carrier_code)
    d_iso = leg.day.isoformat()
    if group == "ryanair":
        url = (
            "https://www.ryanair.com/ie/en/trip/flights/select"
            f"?adults=1&teens=0&children=0&infants=0&dateOut={d_iso}"
            f"&isConnectedFlight=false&discount=0&promoCode=&isReturn=false"
            f"&originIata={leg.origin}&destinationIata={leg.destination}"
        )
        return (f"Book {direction} (Ryanair)", url)
    if group == "wizz":
        url = (
            f"https://wizzair.com/en-gb/booking/select-flight/"
            f"{leg.origin}/{leg.destination}/{d_iso}/null/1/0/0/null"
        )
        return (f"Book {direction} (Wizz Air)", url)
    if group == "airbaltic":
        url = (
            f"https://www.airbaltic.com/en/book-flight?"
            f"originCode={leg.origin}&destinCode={leg.destination}"
            f"&departureDate={d_iso}&tripType=oneway&numAdt=1"
        )
        return (f"Book {direction} (airBaltic)", url)
    if group == "norwegian":
        url = (
            f"https://www.norwegian.com/en/ipc/availability/avaday?"
            f"D_City={leg.origin}&A_City={leg.destination}"
            f"&D_Day={leg.day.day:02d}&D_Month={leg.day.strftime('%Y%m')}"
            f"&TripType=1&AdultCount=1"
        )
        return (f"Book {direction} (Norwegian)", url)
    if group == "easyjet":
        url = (
            f"https://www.easyjet.com/en/buy/flights?"
            f"dep={leg.origin}&dest={leg.destination}&dd={d_iso}&apax=1"
        )
        return (f"Book {direction} (easyJet)", url)
    return (
        f"{direction} · Google Flights",
        _google_flights_url(leg.origin, leg.destination, leg.day, leg.currency),
    )


def build_booking_links(
    outbound: DailyFare,
    inbound: DailyFare,
    provider_booking_url: Optional[str] = None,
) -> List[Tuple[str, str]]:
    """Build labeled (label, url) booking links using direct airline sites or Google Flights."""
    del provider_booking_url  # Kiwi booking buttons intentionally omitted
    out_group = _airline_group_key(outbound.carrier_code)
    in_group = _airline_group_key(inbound.carrier_code)
    same_origin = outbound.origin == inbound.destination

    if same_origin and out_group == in_group:
        if out_group == "ryanair":
            return [("Book on Ryanair", build_ryanair_booking_urls(outbound, inbound)[0])]
        if out_group == "wizz":
            return [(
                "Book on Wizz Air",
                f"https://wizzair.com/en-gb/booking/select-flight/"
                f"{outbound.origin}/{outbound.destination}/"
                f"{outbound.day.isoformat()}/{inbound.day.isoformat()}/1/0/0/null",
            )]
        if out_group == "airbaltic":
            return [(
                "Book on airBaltic",
                f"https://www.airbaltic.com/en/book-flight?"
                f"originCode={outbound.origin}&destinCode={outbound.destination}"
                f"&departureDate={outbound.day.isoformat()}&returnDate={inbound.day.isoformat()}"
                f"&tripType=roundtrip&numAdt=1",
            )]
        if out_group == "norwegian":
            return [(
                "Book on Norwegian",
                f"https://www.norwegian.com/en/ipc/availability/avaday?"
                f"D_City={outbound.origin}&A_City={outbound.destination}"
                f"&D_Day={outbound.day.day:02d}&D_Month={outbound.day.strftime('%Y%m')}"
                f"&R_Day={inbound.day.day:02d}&R_Month={inbound.day.strftime('%Y%m')}"
                f"&TripType=2&AdultCount=1",
            )]
        if out_group == "easyjet":
            return [(
                "Book on easyJet",
                f"https://www.easyjet.com/en/buy/flights?"
                f"dep={outbound.origin}&dest={outbound.destination}"
                f"&dd={outbound.day.isoformat()}&rd={inbound.day.isoformat()}&apax=1",
            )]
        return [(
            "Google Flights",
            _google_flights_url(
                outbound.origin, outbound.destination, outbound.day, outbound.currency, inbound.day
            ),
        )]

    return [
        _one_way_booking_link(outbound, "Out"),
        _one_way_booking_link(inbound, "Back"),
    ]


def score_trip(
    outbound: DailyFare,
    inbound: DailyFare,
    route: RouteInfo,
    public_holidays: Dict[date, str],
    free_departure_after: Optional[time] = time(17, 0),
    free_arrival_before: Optional[time] = time(9, 0),
    weights: Tuple[float, float, float] = WEIGHT_PRESETS["balanced"],
    total_price_override: Optional[float] = None,
    source: str = "ryanair",
    provider_booking_url: Optional[str] = None,
) -> ScoredTrip:
    nights = (inbound.day - outbound.day).days
    if total_price_override is not None:
        total_price = round(float(total_price_override), 2)
    else:
        total_price = round(float((outbound.price or 0.0) + (inbound.price or 0.0)), 2)

    is_open_jaw = outbound.origin != inbound.destination
    out_c = (outbound.carrier_code or "FR").upper()
    in_c = (inbound.carrier_code or "FR").upper()
    is_mixed_airline = out_c != in_c

    leave_days, holidays_used, day_breakdown = calculate_leave_days(
        outbound.departure_time,
        inbound.arrival_time,
        public_holidays,
        free_departure_after=free_departure_after,
        free_arrival_before=free_arrival_before,
    )
    (
        total_away_hours,
        destination_hours,
        usable_dest_hours,
        usable_dest_days,
        timing_score,
    ) = calculate_timing_metrics(outbound, inbound, nights)

    price_per_usable_day = round(total_price / max(0.5, usable_dest_days), 2)
    price_score = round(
        0.6 * _clamp(100.0 - (total_price - 30.0) * 100.0 / 270.0)
        + 0.4 * _clamp(100.0 - (price_per_usable_day - 15.0) * 100.0 / 85.0),
        1,
    )

    if leave_days == 0:
        leave_score = round(min(100.0, 88.0 + usable_dest_days * 4.0), 1)
        efficiency_ratio = float("inf") if usable_dest_days > 0 else 0.0
    else:
        leave_score = round(_clamp((usable_dest_days / leave_days) * 28.0 - leave_days * 4.0), 1)
        efficiency_ratio = round(usable_dest_days / leave_days, 2)

    w_price, w_leave, w_timing = weights
    overall_score = round(
        w_price * price_score + w_leave * leave_score + w_timing * timing_score, 1
    )

    booking_links = build_booking_links(outbound, inbound, provider_booking_url)
    booking_urls = [url for _, url in booking_links]

    metro_key, metro_name = get_metro_info(outbound.destination, route.city_name)
    is_dest_airport_swap = outbound.destination != inbound.origin

    return ScoredTrip(
        outbound=outbound,
        inbound=inbound,
        destination_name=route.destination_name,
        city_name=route.city_name,
        country_code=route.country_code,
        country_name=route.country_name,
        is_open_jaw=is_open_jaw,
        total_price=total_price,
        currency=outbound.currency,
        nights=nights,
        total_away_hours=total_away_hours,
        destination_hours=destination_hours,
        usable_dest_hours=usable_dest_hours,
        usable_dest_days=usable_dest_days,
        leave_days=leave_days,
        public_holidays_used=holidays_used,
        day_breakdown=day_breakdown,
        efficiency_ratio=efficiency_ratio,
        price_per_usable_day=price_per_usable_day,
        price_score=price_score,
        leave_score=leave_score,
        timing_score=timing_score,
        overall_score=overall_score,
        booking_urls=booking_urls,
        outbound_carrier_code=out_c,
        outbound_carrier_name=outbound.carrier_name or out_c,
        inbound_carrier_code=in_c,
        inbound_carrier_name=inbound.carrier_name or in_c,
        is_mixed_airline=is_mixed_airline,
        source=source,
        booking_links=booking_links,
        metro_key=metro_key,
        metro_name=metro_name,
        is_dest_airport_swap=is_dest_airport_swap,
    )


def find_holiday_opportunities(
    start_date: date,
    end_date: date,
    public_holidays: Dict[date, str],
) -> List[HolidayOpportunity]:
    """Identify optimal long-weekend windows for weekday public holidays in [start_date, end_date]."""
    weekday_holidays = sorted(
        (d, name)
        for d, name in public_holidays.items()
        if start_date <= d <= end_date and d.weekday() < 5
    )
    if not weekday_holidays:
        return []

    clusters: List[List[Tuple[date, str]]] = []
    for item in weekday_holidays:
        if clusters and (item[0] - clusters[-1][-1][0]).days <= 2:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    seen_windows: Set[Tuple[date, date]] = set()
    opportunities: List[HolidayOpportunity] = []

    for cluster in clusters:
        first_h = cluster[0][0]
        last_h = cluster[-1][0]
        label = " + ".join(dict.fromkeys(name for _, name in cluster))
        candidates: List[Tuple[date, date, str]] = []

        if len(cluster) > 1:
            win_start = first_h - timedelta(days=first_h.weekday())
            win_start = min(first_h, win_start - timedelta(days=2))
            win_end = last_h + timedelta(days=(6 - last_h.weekday()))
            candidates.append((win_start, win_end, "Multi-holiday break"))
            fri_before = first_h - timedelta(days=(first_h.weekday() - 4) % 7 or 7)
            if first_h.weekday() <= 2:
                candidates.append((fri_before, win_end, "Fri eve to Sun"))
        else:
            wd = first_h.weekday()
            if wd == 0:
                candidates.append((first_h - timedelta(days=3), first_h, "3-day weekend (Fri eve -> Mon)"))
                candidates.append((first_h - timedelta(days=4), first_h, "4-day break (take Thu off)"))
            elif wd == 1:
                candidates.append((first_h - timedelta(days=4), first_h, "4-day weekend (bridge Mon)"))
            elif wd == 2:
                candidates.append((first_h - timedelta(days=5), first_h, "5-day break (take Mon-Tue off)"))
            elif wd == 3:
                candidates.append((first_h, first_h + timedelta(days=3), "4-day weekend (bridge Fri)"))
            elif wd == 4:
                candidates.append((first_h - timedelta(days=1), first_h + timedelta(days=2), "3-day weekend (Thu eve -> Sun)"))

        for w_start, w_end, note in candidates:
            if w_start < start_date or w_end > end_date:
                continue
            if (w_start, w_end) in seen_windows:
                continue
            seen_windows.add((w_start, w_end))

            dep_hour = 18 if ("eve" in note or w_start.weekday() == 4) else 10
            leave_days, _, _ = calculate_leave_days(
                datetime.combine(w_start, time(dep_hour, 0)),
                datetime.combine(w_end, time(20, 0)),
                public_holidays,
            )
            nights = (w_end - w_start).days
            total_days = nights + 1
            eff = float("inf") if leave_days == 0 else round(total_days / leave_days, 2)
            opportunities.append(
                HolidayOpportunity(
                    name=label,
                    holidays=cluster,
                    start_date=w_start,
                    end_date=w_end,
                    nights=nights,
                    total_days=total_days,
                    leave_days=leave_days,
                    efficiency_ratio=eff,
                    note=note,
                )
            )

    opportunities.sort(key=lambda o: (o.leave_days, -o.total_days, o.start_date))
    return opportunities


def matches_destination_preset(route: RouteInfo, preset: str) -> bool:
    preset = (preset or "all").lower()
    if preset == "all":
        return True
    if preset == "warm":
        return (
            route.country_code in WARM_COUNTRIES
            or route.destination in SOUTHERN_FRANCE_AIRPORTS
        )
    if preset == "islands":
        return route.destination in ISLAND_AIRPORTS
    if preset == "cities":
        return route.destination in CITY_BREAK_AIRPORTS
    return True


def iter_months_in_range(start_date: date, end_date: date) -> List[date]:
    months: List[date] = []
    cur = start_date.replace(day=1)
    end_month = end_date.replace(day=1)
    while cur <= end_month:
        months.append(cur)
        if cur.month == 12:
            cur = date(cur.year + 1, 1, 1)
        else:
            cur = date(cur.year, cur.month + 1, 1)
    return months


def parse_kiwi_itineraries(
    payload: dict, currency: str
) -> List[ProviderRoundTrip]:
    """Parse Kiwi GraphQL `returnItineraries` response into direct round-trip tuples."""
    data = (payload or {}).get("data") or {}
    ri = data.get("returnItineraries") or {}
    if ri.get("__typename") != "Itineraries":
        return []

    parsed: List[ProviderRoundTrip] = []
    for item in ri.get("itineraries") or []:
        out_segs = (item.get("outbound") or {}).get("sectorSegments") or []
        in_segs = (item.get("inbound") or {}).get("sectorSegments") or []
        if len(out_segs) != 1 or len(in_segs) != 1:
            continue

        out_seg = out_segs[0].get("segment") or {}
        in_seg = in_segs[0].get("segment") or {}
        price_raw = (item.get("price") or {}).get("amount")
        if price_raw is None:
            continue
        try:
            total_price = float(price_raw)
        except (TypeError, ValueError):
            continue

        out_src = out_seg.get("source") or {}
        out_dst = out_seg.get("destination") or {}
        in_src = in_seg.get("source") or {}
        in_dst = in_seg.get("destination") or {}

        out_src_st = out_src.get("station") or {}
        out_dst_st = out_dst.get("station") or {}
        in_src_st = in_src.get("station") or {}
        in_dst_st = in_dst.get("station") or {}

        if not (
            out_src_st.get("code")
            and out_dst_st.get("code")
            and in_src_st.get("code")
            and in_dst_st.get("code")
            and out_src.get("localTime")
            and out_dst.get("localTime")
            and in_src.get("localTime")
            and in_dst.get("localTime")
        ):
            continue

        out_carrier = out_seg.get("carrier") or {}
        in_carrier = in_seg.get("carrier") or {}
        out_c_code = (out_carrier.get("code") or "").upper()
        in_c_code = (in_carrier.get("code") or "").upper()

        out_dep_dt = datetime.fromisoformat(out_src["localTime"][:19])
        out_arr_dt = datetime.fromisoformat(out_dst["localTime"][:19])
        in_dep_dt = datetime.fromisoformat(in_src["localTime"][:19])
        in_arr_dt = datetime.fromisoformat(in_dst["localTime"][:19])

        out_flight_no = (
            f"{out_c_code} {out_seg['code']}" if out_seg.get("code") else None
        )
        in_flight_no = (
            f"{in_c_code} {in_seg['code']}" if in_seg.get("code") else None
        )

        outbound = DailyFare(
            origin=out_src_st["code"].upper(),
            destination=out_dst_st["code"].upper(),
            day=out_dep_dt.date(),
            departure_time=out_dep_dt,
            arrival_time=out_arr_dt,
            price=None,
            currency=currency.upper(),
            carrier_code=out_c_code,
            carrier_name=out_carrier.get("name") or out_c_code,
            flight_number=out_flight_no,
        )
        inbound = DailyFare(
            origin=in_src_st["code"].upper(),
            destination=in_dst_st["code"].upper(),
            day=in_dep_dt.date(),
            departure_time=in_dep_dt,
            arrival_time=in_arr_dt,
            price=None,
            currency=currency.upper(),
            carrier_code=in_c_code,
            carrier_name=in_carrier.get("name") or in_c_code,
            flight_number=in_flight_no,
        )

        city = out_dst_st.get("city") or {}
        country = city.get("country") or {}
        route = RouteInfo(
            origin=outbound.origin,
            destination=outbound.destination,
            destination_name=out_dst_st.get("name") or outbound.destination,
            city_name=city.get("name") or out_dst_st.get("name") or outbound.destination,
            country_code=(country.get("code") or "").upper(),
            country_name=country.get("name") or "",
        )

        edges = (item.get("bookingOptions") or {}).get("edges") or []
        booking_url = (
            (edges[0].get("node") or {}).get("bookingUrl") if edges else ""
        ) or ""

        parsed.append((outbound, inbound, route, total_price, booking_url))

    return parsed


def parse_kiwi_oneway_itineraries(
    payload: dict, currency: str, direction: str = "outbound"
) -> List[Tuple[DailyFare, RouteInfo]]:
    """Parse Kiwi GraphQL `onewayItineraries` response into direct (DailyFare, RouteInfo) pairs."""
    data = (payload or {}).get("data") or {}
    ow = data.get("onewayItineraries") or {}
    if ow.get("__typename") != "Itineraries":
        return []

    parsed: List[Tuple[DailyFare, RouteInfo]] = []
    for item in ow.get("itineraries") or []:
        segs = (item.get("sector") or {}).get("sectorSegments") or []
        if len(segs) != 1:
            continue
        seg = segs[0].get("segment") or {}
        price_raw = (item.get("price") or {}).get("amount")
        if price_raw is None:
            continue
        try:
            price = float(price_raw)
        except (TypeError, ValueError):
            continue

        src = seg.get("source") or {}
        dst = seg.get("destination") or {}
        src_st = src.get("station") or {}
        dst_st = dst.get("station") or {}
        if not (
            src_st.get("code")
            and dst_st.get("code")
            and src.get("localTime")
            and dst.get("localTime")
        ):
            continue

        carrier = seg.get("carrier") or {}
        c_code = (carrier.get("code") or "").upper()
        dep_dt = datetime.fromisoformat(src["localTime"][:19])
        arr_dt = datetime.fromisoformat(dst["localTime"][:19])
        flight_no = f"{c_code} {seg['code']}" if seg.get("code") else None

        fare = DailyFare(
            origin=src_st["code"].upper(),
            destination=dst_st["code"].upper(),
            day=dep_dt.date(),
            departure_time=dep_dt,
            arrival_time=arr_dt,
            price=price,
            currency=currency.upper(),
            carrier_code=c_code,
            carrier_name=carrier.get("name") or c_code,
            flight_number=flight_no,
        )

        # For outbound legs the destination airport is the foreign city; for inbound legs it's the origin airport
        city_st = dst_st if direction == "outbound" else src_st
        city = city_st.get("city") or {}
        country = city.get("country") or {}
        gps = city_st.get("gps") or {}
        route = RouteInfo(
            origin=fare.origin if direction == "outbound" else fare.destination,
            destination=city_st["code"].upper(),
            destination_name=city_st.get("name") or city_st["code"].upper(),
            city_name=city.get("name") or city_st.get("name") or city_st["code"].upper(),
            country_code=(country.get("code") or "").upper(),
            country_name=country.get("name") or "",
            latitude=gps.get("lat"),
            longitude=gps.get("lng"),
        )
        parsed.append((fare, route))

    return parsed


class KiwiMultiAirlineClient:
    """Queries Kiwi.com's public CORS-enabled GraphQL API for non-Ryanair direct flights."""

    supports_oneway = True

    def __init__(self, timeout: float = 15.0):
        self.timeout = timeout
        self._local = threading.local()

    def _get_session(self) -> requests.Session:
        sess = getattr(self._local, "session", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update({
                "User-Agent": "Mozilla/5.0",
                "Content-Type": "application/json",
            })
            self._local.session = sess
        return sess

    def search_country_oneway(
        self,
        origins: Sequence[str],
        country_code: str,
        start_date: date,
        end_date: date,
        direction: str = "outbound",
        currency: str = "EUR",
        exclude_carriers: Optional[Sequence[str]] = None,
        limit: int = 50,
    ) -> List[Tuple[DailyFare, RouteInfo]]:
        home_ids = [f"Station:airport:{o.upper()}" for o in origins]
        country_ids = [f"Country:{country_code.upper()}"]
        src_ids, dst_ids = (home_ids, country_ids) if direction == "outbound" else (country_ids, home_ids)

        flt: dict = {"maxStopsCount": 0, "limit": limit}
        if exclude_carriers:
            flt["excludeCarriers"] = [c.upper() for c in exclude_carriers]

        variables = {
            "search": {
                "itinerary": {
                    "source": {"ids": src_ids},
                    "destination": {"ids": dst_ids},
                    "outboundDepartureDate": {
                        "start": f"{start_date.isoformat()}T00:00:00",
                        "end": f"{end_date.isoformat()}T23:59:59",
                    },
                },
                "passengers": {"adults": 1},
                "cabinClass": {"cabinClass": "ECONOMY", "applyMixedClasses": False},
            },
            "filter": flt,
            "options": {
                "currency": currency.lower(),
                "locale": "en",
                "partner": "skypicker",
                "sortBy": "PRICE",
                "sortOrder": "ASCENDING",
            },
        }
        sess = self._get_session()
        resp = sess.post(
            KIWI_ONEWAY_URL,
            json={"query": KIWI_ONEWAY_QUERY, "variables": variables},
            timeout=self.timeout,
        )
        resp.raise_for_status()
        payload = resp.json()
        if payload.get("errors"):
            raise RuntimeError(f"Kiwi oneway GraphQL error for {country_code}: {payload['errors'][0]}")
        return parse_kiwi_oneway_itineraries(payload, currency, direction=direction)

    def search_country(
        self,
        origins: Sequence[str],
        country_code: str,
        start_date: date,
        end_date: date,
        min_nights: int,
        max_nights: int,
        currency: str = "EUR",
        exclude_carriers: Optional[Sequence[str]] = None,
        limit: int = 50,
    ) -> List[ProviderRoundTrip]:
        flt: dict = {
            "maxStopsCount": 0,
            "allowReturnFromDifferentCity": False,
            "allowChangeInboundDestination": True,
            "allowChangeInboundSource": False,
            "limit": limit,
        }
        if exclude_carriers:
            flt["excludeCarriers"] = [c.upper() for c in exclude_carriers]

        variables = {
            "search": {
                "itinerary": {
                    "source": {"ids": [f"Station:airport:{o.upper()}" for o in origins]},
                    "destination": {"ids": [f"Country:{country_code.upper()}"]},
                    "outboundDepartureDate": {
                        "start": f"{start_date.isoformat()}T00:00:00",
                        "end": f"{end_date.isoformat()}T23:59:59",
                    },
                    "inboundDepartureDate": {
                        "start": f"{start_date.isoformat()}T00:00:00",
                        "end": f"{end_date.isoformat()}T23:59:59",
                    },
                    "nightsCount": {
                        "start": max(0, int(min_nights)),
                        "end": max(int(min_nights), int(max_nights)),
                    },
                },
                "passengers": {"adults": 1},
                "cabinClass": {"cabinClass": "ECONOMY", "applyMixedClasses": False},
            },
            "filter": flt,
            "options": {
                "currency": currency.lower(),
                "locale": "en",
                "partner": "skypicker",
                "sortBy": "PRICE",
                "sortOrder": "ASCENDING",
            },
        }

        sess = self._get_session()
        resp = sess.post(
            KIWI_GRAPHQL_URL,
            json={"query": KIWI_RETURN_QUERY, "variables": variables},
            timeout=self.timeout,
        )
        resp.raise_for_status()
        payload = resp.json()
        if payload.get("errors"):
            raise RuntimeError(f"Kiwi GraphQL error for {country_code}: {payload['errors'][0]}")
        return parse_kiwi_itineraries(payload, currency)


class _SQLiteFareCache:
    def __init__(self, db_path: str, ttl_seconds: int = 1800):
        self.db_path = db_path
        self.ttl_seconds = ttl_seconds
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS monthly_fares_cache (
                cache_key TEXT PRIMARY KEY,
                fetched_at REAL NOT NULL,
                payload TEXT NOT NULL
            )
            """
        )
        self._conn.commit()

    def get(self, key: str) -> Optional[Tuple[List[DailyFare], List[DailyFare]]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT fetched_at, payload FROM monthly_fares_cache WHERE cache_key = ?",
                (key,),
            ).fetchone()
        if not row:
            return None
        fetched_at, payload = row
        if time_module.time() - fetched_at > self.ttl_seconds:
            return None
        data = json.loads(payload)
        return (
            [self._deserialize_fare(item) for item in data["outbound"]],
            [self._deserialize_fare(item) for item in data["inbound"]],
        )

    def set(self, key: str, value: Tuple[List[DailyFare], List[DailyFare]]) -> None:
        payload = json.dumps(
            {
                "outbound": [self._serialize_fare(f) for f in value[0]],
                "inbound": [self._serialize_fare(f) for f in value[1]],
            }
        )
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO monthly_fares_cache (cache_key, fetched_at, payload)
                VALUES (?, ?, ?)
                """,
                (key, time_module.time(), payload),
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @staticmethod
    def _serialize_fare(fare: DailyFare) -> dict:
        return {
            "origin": fare.origin,
            "destination": fare.destination,
            "day": fare.day.isoformat(),
            "departure_time": fare.departure_time.isoformat(),
            "arrival_time": fare.arrival_time.isoformat(),
            "price": fare.price,
            "currency": fare.currency,
            "carrier_code": fare.carrier_code,
            "carrier_name": fare.carrier_name,
            "flight_number": fare.flight_number,
        }

    @staticmethod
    def _deserialize_fare(item: dict) -> DailyFare:
        return DailyFare(
            origin=item["origin"],
            destination=item["destination"],
            day=date.fromisoformat(item["day"]),
            departure_time=datetime.fromisoformat(item["departure_time"]),
            arrival_time=datetime.fromisoformat(item["arrival_time"]),
            price=float(item["price"]) if item["price"] is not None else None,
            currency=item["currency"],
            carrier_code=item.get("carrier_code", "FR"),
            carrier_name=item.get("carrier_name", "Ryanair"),
            flight_number=item.get("flight_number"),
        )


class FlightFinder:
    def __init__(
        self,
        currency: str = "EUR",
        api: Optional[Ryanair] = None,
        kiwi_client: Optional[KiwiMultiAirlineClient] = None,
        cache_path: Optional[str] = None,
        cache_ttl_seconds: int = 1800,
        max_workers: int = 10,
    ):
        self.currency = currency.upper()
        self.api = api if api is not None else Ryanair(currency=self.currency)
        # Keep unit tests passing api=Mock() offline unless kiwi_client is explicitly passed
        self.kiwi_client = (
            kiwi_client
            if kiwi_client is not None
            else (KiwiMultiAirlineClient() if api is None else None)
        )
        self.max_workers = max_workers
        self._mem_cache: Dict[str, Tuple[List[DailyFare], List[DailyFare]]] = {}
        self._cache_lock = threading.Lock()
        self._db_cache = (
            _SQLiteFareCache(cache_path, ttl_seconds=cache_ttl_seconds)
            if cache_path
            else None
        )

    def close(self) -> None:
        if self._db_cache is not None:
            self._db_cache.close()

    def _get_cached_month(
        self, origin: str, destination: str, month_start: date
    ) -> Tuple[List[DailyFare], List[DailyFare]]:
        key = f"{self.currency}:{origin}:{destination}:{month_start.isoformat()}"
        with self._cache_lock:
            if key in self._mem_cache:
                return self._mem_cache[key]
        if self._db_cache is not None:
            cached = self._db_cache.get(key)
            if cached is not None:
                with self._cache_lock:
                    self._mem_cache[key] = cached
                return cached

        result = self.api.get_round_trip_cheapest_per_day(origin, destination, month_start)
        with self._cache_lock:
            self._mem_cache[key] = result
        if self._db_cache is not None:
            self._db_cache.set(key, result)
        return result

    @staticmethod
    def _trip_matches_airlines(trip: ScoredTrip, allowed: Optional[Set[str]]) -> bool:
        if not allowed:
            return True
        if "MIXED" in allowed and trip.is_mixed_airline:
            return True
        return (
            trip.outbound_carrier_code in allowed
            and trip.inbound_carrier_code in allowed
        )

    def search(
        self,
        origins: Sequence[str],
        start_date: date,
        end_date: date,
        min_nights: int = 2,
        max_nights: int = 5,
        preset: str = "all",
        destinations: Optional[Sequence[str]] = None,
        exclude_destinations: Optional[Sequence[str]] = None,
        allow_open_jaw: bool = True,
        holiday_country: str = "LT",
        max_price: Optional[float] = None,
        max_leave_days: Optional[int] = None,
        outbound_weekdays: Optional[Set[int]] = None,
        inbound_weekdays: Optional[Set[int]] = None,
        avoid_redeye: bool = False,
        free_departure_after: Optional[time] = time(17, 0),
        free_arrival_before: Optional[time] = time(9, 0),
        weights_preset: str = "balanced",
        sort_by: str = "overall",
        best_per_destination: bool = False,
        include_other_airlines: bool = True,
        airlines: Optional[Sequence[str]] = None,
        allow_cross_airline: bool = True,
        allow_metro_pairing: bool = True,
    ) -> Tuple[List[ScoredTrip], List[HolidayOpportunity]]:
        norm_origins = list(dict.fromkeys(o.strip().upper() for o in origins if o.strip()))
        if not norm_origins:
            return [], []

        dest_filter = (
            {d.strip().upper() for d in destinations if d.strip()}
            if destinations
            else None
        )
        exclude_set = {d.strip().upper() for d in (exclude_destinations or []) if d.strip()}
        allowed_carriers = expand_airline_codes(airlines)

        want_ryanair = allowed_carriers is None or bool(
            allowed_carriers & AIRLINE_ALIASES["ryanair"]
        )
        want_other = (
            include_other_airlines
            and self.kiwi_client is not None
            and (
                allowed_carriers is None
                or "MIXED" in allowed_carriers
                or bool(allowed_carriers - AIRLINE_ALIASES["ryanair"])
            )
        )

        # Target countries for Kiwi fan-out
        kiwi_countries: List[str] = []
        if want_other:
            if dest_filter is not None:
                explicit_cc = sorted(c for c in dest_filter if len(c) == 2)
                kiwi_countries = explicit_cc if explicit_cc else EUROPEAN_SEARCH_COUNTRIES
            elif preset == "warm":
                kiwi_countries = sorted(WARM_COUNTRIES | {"FR"})
            else:
                kiwi_countries = EUROPEAN_SEARCH_COUNTRIES

        outbound_by_dest: Dict[str, List[DailyFare]] = {}
        inbound_by_dest: Dict[str, List[DailyFare]] = {}
        route_meta: Dict[str, RouteInfo] = {}
        kiwi_trips_raw: List[ProviderRoundTrip] = []
        kiwi_out_legs: List[Tuple[DailyFare, RouteInfo]] = []
        kiwi_in_legs: List[Tuple[DailyFare, RouteInfo]] = []

        def _fetch_ryanair() -> None:
            routes_by_origin: Dict[str, List[RouteInfo]] = {}
            with concurrent.futures.ThreadPoolExecutor(max_workers=self.max_workers) as ex:
                future_map = {
                    ex.submit(self.api.get_routes, orig): orig for orig in norm_origins
                }
                for fut in concurrent.futures.as_completed(future_map):
                    orig = future_map[fut]
                    try:
                        routes = fut.result()
                    except Exception as exc:
                        logger.warning("Failed to fetch routes from %s: %s", orig, exc)
                        routes = []
                    filtered: List[RouteInfo] = []
                    for r in routes:
                        if r.destination in exclude_set or r.destination in norm_origins:
                            continue
                        if dest_filter is not None:
                            if r.destination not in dest_filter and r.country_code not in dest_filter:
                                continue
                        elif not matches_destination_preset(r, preset):
                            continue
                        filtered.append(r)
                        route_meta.setdefault(r.destination, r)
                    routes_by_origin[orig] = filtered

            months = iter_months_in_range(start_date, end_date)
            fetch_tasks = [
                (orig, r.destination, m)
                for orig, routes in routes_by_origin.items()
                for r in routes
                for m in months
            ]
            with concurrent.futures.ThreadPoolExecutor(max_workers=self.max_workers) as ex:
                future_map = {
                    ex.submit(self._get_cached_month, orig, dest, m): (orig, dest, m)
                    for orig, dest, m in fetch_tasks
                }
                for fut in concurrent.futures.as_completed(future_map):
                    orig, dest, m = future_map[fut]
                    try:
                        out_fares, in_fares = fut.result()
                    except Exception as exc:
                        logger.warning("Failed fares %s-%s %s: %s", orig, dest, m, exc)
                        continue
                    if out_fares:
                        outbound_by_dest.setdefault(dest, []).extend(
                            f for f in out_fares if start_date <= f.day <= end_date
                        )
                    if in_fares:
                        inbound_by_dest.setdefault(dest, []).extend(
                            f for f in in_fares if start_date <= f.day <= end_date
                        )

        def _fetch_kiwi() -> None:
            if not self.kiwi_client:
                return
            exclude_fr = ["FR"] if want_ryanair else None
            use_oneway = getattr(self.kiwi_client, "supports_oneway", False) is True
            if use_oneway:
                jobs = [
                    (cc, direction)
                    for cc in kiwi_countries
                    for direction in ("outbound", "inbound")
                ]
                with concurrent.futures.ThreadPoolExecutor(max_workers=min(10, self.max_workers)) as ex:
                    future_map = {
                        ex.submit(
                            self.kiwi_client.search_country_oneway,
                            norm_origins,
                            cc,
                            start_date,
                            end_date,
                            direction,
                            self.currency,
                            exclude_fr,
                            50,
                        ): (cc, direction)
                        for cc, direction in jobs
                    }
                    for fut in concurrent.futures.as_completed(future_map):
                        cc, direction = future_map[fut]
                        try:
                            rows = fut.result()
                        except Exception as exc:
                            logger.warning("Kiwi oneway %s failed for %s: %s", direction, cc, exc)
                            continue
                        if direction == "outbound":
                            kiwi_out_legs.extend(rows)
                        else:
                            kiwi_in_legs.extend(rows)
                return

            with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, self.max_workers)) as ex:
                future_map = {
                    ex.submit(
                        self.kiwi_client.search_country,
                        norm_origins,
                        cc,
                        start_date,
                        end_date,
                        min_nights,
                        max_nights,
                        self.currency,
                        exclude_fr,
                        50,
                    ): cc
                    for cc in kiwi_countries
                }
                for fut in concurrent.futures.as_completed(future_map):
                    cc = future_map[fut]
                    try:
                        kiwi_trips_raw.extend(fut.result())
                    except Exception as exc:
                        logger.warning("Kiwi search failed for %s: %s", cc, exc)

        # 1. Run Ryanair and Kiwi fetches in parallel
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as top_ex:
            tasks = []
            if want_ryanair:
                tasks.append(top_ex.submit(_fetch_ryanair))
            if want_other:
                tasks.append(top_ex.submit(_fetch_kiwi))
            for t in tasks:
                t.result()

        # 2. Load public holidays dynamically
        public_holidays = get_public_holidays(holiday_country, start_date, end_date)
        opportunities = find_holiday_opportunities(start_date, end_date, public_holidays)
        weights = WEIGHT_PRESETS.get(weights_preset, WEIGHT_PRESETS["balanced"])

        deduped_trips: Dict[Tuple, ScoredTrip] = {}

        def _consider_trip(scored: ScoredTrip) -> None:
            if max_price is not None and scored.total_price > max_price:
                return
            if max_leave_days is not None and scored.leave_days > max_leave_days:
                return
            if not self._trip_matches_airlines(scored, allowed_carriers):
                return
            key = (
                scored.outbound.origin,
                scored.outbound.destination,
                scored.outbound.departure_time,
                scored.inbound.departure_time,
                scored.inbound.destination,
                scored.outbound_carrier_code,
                scored.inbound_carrier_code,
            )
            existing = deduped_trips.get(key)
            if existing is None or scored.total_price < existing.total_price:
                deduped_trips[key] = scored

        # 3a. Merge Kiwi one-way legs into unified leg pools (enables FR+W6/BT/DY + same-city metro pairing!)
        for fare, route in kiwi_out_legs:
            dest = route.destination
            if dest in exclude_set or dest in norm_origins:
                continue
            if dest_filter is not None:
                if dest not in dest_filter and route.country_code not in dest_filter:
                    continue
            elif not matches_destination_preset(route, preset):
                continue
            if start_date <= fare.day <= end_date:
                outbound_by_dest.setdefault(dest, []).append(fare)
                route_meta.setdefault(dest, route)

        for fare, route in kiwi_in_legs:
            dest = route.destination
            if dest in exclude_set or dest in norm_origins:
                continue
            if dest_filter is not None:
                if dest not in dest_filter and route.country_code not in dest_filter:
                    continue
            elif not matches_destination_preset(route, preset):
                continue
            if start_date <= fare.day <= end_date:
                inbound_by_dest.setdefault(dest, []).append(fare)
                route_meta.setdefault(dest, route)

        # Deduplicate legs and group by metro city (when allow_metro_pairing=True) or airport code
        outbound_by_group: Dict[str, Dict[Tuple, DailyFare]] = {}
        inbound_by_group: Dict[str, Dict[Tuple, DailyFare]] = {}
        for dest, fares in outbound_by_dest.items():
            route = route_meta[dest]
            metro_key, _ = get_metro_info(dest, route.city_name)
            gkey = metro_key if allow_metro_pairing else dest
            bucket = outbound_by_group.setdefault(gkey, {})
            for f in fares:
                if outbound_weekdays is not None and f.day.weekday() not in outbound_weekdays:
                    continue
                if avoid_redeye and f.departure_time.time() < time(6, 30):
                    continue
                lkey = (f.origin, f.destination, f.departure_time, f.carrier_code)
                prev = bucket.get(lkey)
                if prev is None or (f.price or float("inf")) < (prev.price or float("inf")):
                    bucket[lkey] = f

        for dest, fares in inbound_by_dest.items():
            route = route_meta[dest]
            metro_key, _ = get_metro_info(dest, route.city_name)
            gkey = metro_key if allow_metro_pairing else dest
            bucket = inbound_by_group.setdefault(gkey, {})
            for f in fares:
                if inbound_weekdays is not None and f.day.weekday() not in inbound_weekdays:
                    continue
                if avoid_redeye and f.departure_time.time() < time(6, 30):
                    continue
                lkey = (f.origin, f.destination, f.departure_time, f.carrier_code)
                prev = bucket.get(lkey)
                if prev is None or (f.price or float("inf")) < (prev.price or float("inf")):
                    bucket[lkey] = f

        # 3b. Exhaustively pair unified outbound & inbound legs across airlines and same-city airports
        for gkey, out_map in outbound_by_group.items():
            in_map = inbound_by_group.get(gkey)
            if not in_map:
                continue
            in_list = list(in_map.values())
            for out_f in out_map.values():
                out_group = _airline_group_key(out_f.carrier_code)
                route = route_meta[out_f.destination]
                for in_f in in_list:
                    if in_f.day < out_f.day:
                        continue
                    nights = (in_f.day - out_f.day).days
                    if nights < min_nights or nights > max_nights:
                        continue
                    if not allow_metro_pairing and out_f.destination != in_f.origin:
                        continue
                    if not allow_open_jaw and out_f.origin != in_f.destination:
                        continue
                    if not allow_cross_airline and out_group != _airline_group_key(in_f.carrier_code):
                        continue
                    if in_f.departure_time <= out_f.arrival_time + timedelta(hours=3):
                        continue
                    total_p = (out_f.price or 0.0) + (in_f.price or 0.0)
                    if max_price is not None and total_p > max_price:
                        continue

                    trip_src = (
                        "ryanair"
                        if out_f.carrier_code in AIRLINE_ALIASES["ryanair"]
                        and in_f.carrier_code in AIRLINE_ALIASES["ryanair"]
                        else "kiwi"
                    )
                    _consider_trip(
                        score_trip(
                            outbound=out_f,
                            inbound=in_f,
                            route=route,
                            public_holidays=public_holidays,
                            free_departure_after=free_departure_after,
                            free_arrival_before=free_arrival_before,
                            weights=weights,
                            source=trip_src,
                        )
                    )

        # 3c. Merge pre-paired Kiwi round-trips (used when fallback client only supports round-trip)
        for out_f, in_f, route, total_price, booking_url in kiwi_trips_raw:
            dest = route.destination
            if dest in exclude_set or dest in norm_origins:
                continue
            if dest_filter is not None:
                if dest not in dest_filter and route.country_code not in dest_filter:
                    continue
            elif not matches_destination_preset(route, preset):
                continue
            if not (start_date <= out_f.day <= end_date and start_date <= in_f.day <= end_date):
                continue
            nights = (in_f.day - out_f.day).days
            if nights < min_nights or nights > max_nights:
                continue
            if not allow_metro_pairing and out_f.destination != in_f.origin:
                continue
            if not allow_open_jaw and out_f.origin != in_f.destination:
                continue
            if not allow_cross_airline and _airline_group_key(out_f.carrier_code) != _airline_group_key(in_f.carrier_code):
                continue
            if outbound_weekdays is not None and out_f.day.weekday() not in outbound_weekdays:
                continue
            if inbound_weekdays is not None and in_f.day.weekday() not in inbound_weekdays:
                continue
            if avoid_redeye and (
                out_f.departure_time.time() < time(6, 30)
                or in_f.departure_time.time() < time(6, 30)
            ):
                continue
            if in_f.departure_time <= out_f.arrival_time + timedelta(hours=3):
                continue
            if max_price is not None and total_price > max_price:
                continue

            _consider_trip(
                score_trip(
                    outbound=out_f,
                    inbound=in_f,
                    route=route,
                    public_holidays=public_holidays,
                    free_departure_after=free_departure_after,
                    free_arrival_before=free_arrival_before,
                    weights=weights,
                    total_price_override=total_price,
                    source="kiwi",
                    provider_booking_url=booking_url,
                )
            )

        trips = list(deduped_trips.values())

        # 4. Compute percentile price verdicts per metro route (±30 days)
        prices_by_metro: Dict[str, List[Tuple[date, float]]] = {}
        for t in trips:
            prices_by_metro.setdefault(t.metro_key, []).append((t.outbound.day, t.total_price))
        for t in trips:
            comparable = [
                p
                for d, p in prices_by_metro[t.metro_key]
                if abs((d - t.outbound.day).days) <= 30
            ]
            t.price_rating = rate_price(t.total_price, comparable)

        self._sort_trips(trips, sort_by)
        if best_per_destination:
            seen_dest: Set[str] = set()
            deduped_dest: List[ScoredTrip] = []
            for trip in trips:
                dest_code = trip.metro_key if allow_metro_pairing else trip.outbound.destination
                if dest_code in seen_dest:
                    continue
                seen_dest.add(dest_code)
                deduped_dest.append(trip)
            trips = deduped_dest

        return trips, opportunities

    @staticmethod
    def _sort_trips(trips: List[ScoredTrip], sort_by: str) -> None:
        key = (sort_by or "overall").lower()
        if key == "price":
            trips.sort(key=lambda t: (t.total_price, t.leave_days, -t.overall_score))
        elif key == "leave":
            trips.sort(key=lambda t: (t.leave_days, -t.usable_dest_days, t.total_price))
        elif key == "value":
            trips.sort(key=lambda t: (t.price_per_usable_day, t.leave_days, t.total_price))
        elif key == "timing":
            trips.sort(key=lambda t: (-t.timing_score, t.total_price, t.leave_days))
        elif key == "date":
            trips.sort(key=lambda t: (t.outbound.departure_time, t.total_price))
        else:
            trips.sort(key=lambda t: (-t.overall_score, t.total_price, t.leave_days))


def _parse_time_arg(raw: Optional[str]) -> Optional[time]:
    if not raw or raw.lower() in {"off", "none"}:
        return None
    hour, minute = raw.split(":")
    return time(int(hour), int(minute))


def _parse_weekdays_arg(raw: Optional[str]) -> Optional[Set[int]]:
    if not raw:
        return None
    return {(int(tok) - 1) % 7 for tok in raw.split(",") if tok.strip()}


def _format_trip(idx: int, trip: ScoredTrip) -> str:
    open_jaw_tag = " [OPEN-JAW]" if trip.is_open_jaw else ""
    if trip.is_mixed_airline:
        airline_tag = (
            f"[{trip.outbound_carrier_name} + {trip.inbound_carrier_name} · "
            f"{trip.outbound_carrier_code}/{trip.inbound_carrier_code}]"
        )
    else:
        airline_tag = f"[{trip.outbound_carrier_name} · {trip.outbound_carrier_code}]"

    swap_tag = (
        f" [in {trip.outbound.destination} / out {trip.inbound.origin}]"
        if trip.is_dest_airport_swap
        else ""
    )
    verdict_tag = ""
    if trip.price_rating and trip.price_rating.verdict in {"great", "good", "expensive"}:
        lbl = trip.price_rating.verdict.capitalize()
        sign = "+" if trip.price_rating.delta_pct > 0 else ""
        verdict_tag = f" | {lbl} ({sign}{trip.price_rating.delta_pct}% vs median)"
    display_city = trip.metro_name or trip.city_name
    out_dt = trip.outbound.departure_time
    out_arr = trip.outbound.arrival_time
    in_dt = trip.inbound.departure_time
    in_arr = trip.inbound.arrival_time
    hol = (
        f" | Holidays: {', '.join(dict.fromkeys(trip.public_holidays_used))}"
        if trip.public_holidays_used
        else ""
    )
    out_p = f" ({trip.outbound.price:.2f} {trip.currency})" if trip.outbound.price is not None else ""
    in_p = f" ({trip.inbound.price:.2f} {trip.currency})" if trip.inbound.price is not None else ""
    return (
        f"{idx:2d}. {display_city} ({trip.outbound.destination}, {trip.country_code}) "
        f"{airline_tag}{swap_tag}{open_jaw_tag} "
        f"— {trip.total_price:.2f} {trip.currency}{verdict_tag} | Score {trip.overall_score:.1f} "
        f"(P:{trip.price_score:.0f} L:{trip.leave_score:.0f} T:{trip.timing_score:.0f})\n"
        f"    {trip.leave_days} leave day(s) | {trip.nights} nights | "
        f"{trip.usable_dest_days:.1f} usable days | {trip.price_per_usable_day:.0f} {trip.currency}/day{hol}\n"
        f"    OUT: {trip.outbound.origin} {out_dt.strftime('%Y-%m-%d %a %H:%M')} -> "
        f"{trip.outbound.destination} {out_arr.strftime('%H:%M')}{out_p}\n"
        f"    IN : {trip.inbound.origin} {in_dt.strftime('%Y-%m-%d %a %H:%M')} -> "
        f"{trip.inbound.destination} {in_arr.strftime('%H:%M')}{in_p}"
    )


def main(argv: Optional[Sequence[str]] = None) -> int:
    today = date.today()
    parser = argparse.ArgumentParser(
        description="Fast multi-airline deal, timing & holiday-leave optimizer"
    )
    parser.add_argument("--origins", nargs="+", default=["VNO", "KUN"], help="Origin IATA codes")
    parser.add_argument("--start", default=(today + timedelta(days=7)).isoformat())
    parser.add_argument("--end", default=(today + timedelta(days=75)).isoformat())
    parser.add_argument("--min-nights", type=int, default=2)
    parser.add_argument("--max-nights", type=int, default=5)
    parser.add_argument("--max-price", type=float, default=200.0)
    parser.add_argument("--max-leave-days", type=int, default=None)
    parser.add_argument("--preset", choices=["all", "warm", "islands", "cities"], default="all")
    parser.add_argument("--destinations", nargs="*", default=None, help="Airport or country codes")
    parser.add_argument("--exclude", nargs="*", default=None, help="Airport codes to exclude")
    parser.add_argument("--no-open-jaw", action="store_true")
    parser.add_argument("--no-cross-airline", action="store_true", help="Disallow pairing different airlines")
    parser.add_argument("--no-metro-pairing", action="store_true", help="Disallow pairing different airports in same city")
    parser.add_argument("--ryanair-only", action="store_true", help="Skip Kiwi multi-airline scan")
    parser.add_argument(
        "--airlines",
        nargs="*",
        default=None,
        help="Filter airlines by code or name (e.g. wizzair airbaltic norwegian ryanair mixed)",
    )
    parser.add_argument("--holiday-country", default="LT")
    parser.add_argument("--currency", default="EUR")
    parser.add_argument("--outbound-weekdays", default=None, help="e.g. 4,5,6 (1=Mon..7=Sun)")
    parser.add_argument("--inbound-weekdays", default=None, help="e.g. 7,1 (1=Mon..7=Sun)")
    parser.add_argument("--avoid-redeye", action="store_true")
    parser.add_argument("--free-departure-after", default="17:00", help="HH:MM or off")
    parser.add_argument("--free-arrival-before", default="09:00", help="HH:MM or off")
    parser.add_argument("--weights", choices=list(WEIGHT_PRESETS.keys()), default="balanced")
    parser.add_argument(
        "--sort",
        choices=["overall", "price", "leave", "value", "timing", "date"],
        default="overall",
    )
    parser.add_argument("--best-per-destination", action="store_true")
    parser.add_argument("--top", type=int, default=15)
    parser.add_argument("--cache-db", default=None, help="Optional SQLite cache path")
    args = parser.parse_args(argv)

    start_date = date.fromisoformat(args.start)
    end_date = date.fromisoformat(args.end)

    t0 = time_module.perf_counter()
    finder = FlightFinder(currency=args.currency, cache_path=args.cache_db)
    try:
        trips, opportunities = finder.search(
            origins=args.origins,
            start_date=start_date,
            end_date=end_date,
            min_nights=args.min_nights,
            max_nights=args.max_nights,
            preset=args.preset,
            destinations=args.destinations,
            exclude_destinations=args.exclude,
            allow_open_jaw=not args.no_open_jaw,
            holiday_country=args.holiday_country,
            max_price=args.max_price,
            max_leave_days=args.max_leave_days,
            outbound_weekdays=_parse_weekdays_arg(args.outbound_weekdays),
            inbound_weekdays=_parse_weekdays_arg(args.inbound_weekdays),
            avoid_redeye=args.avoid_redeye,
            free_departure_after=_parse_time_arg(args.free_departure_after),
            free_arrival_before=_parse_time_arg(args.free_arrival_before),
            weights_preset=args.weights,
            sort_by=args.sort,
            best_per_destination=args.best_per_destination,
            include_other_airlines=not args.ryanair_only,
            airlines=args.airlines,
            allow_cross_airline=not args.no_cross_airline,
            allow_metro_pairing=not args.no_metro_pairing,
        )
    finally:
        finder.close()
    elapsed = time_module.perf_counter() - t0

    carriers_seen = sorted(
        {t.outbound_carrier_code for t in trips} | {t.inbound_carrier_code for t in trips}
    )
    print(
        f"Origins: {', '.join(o.upper() for o in args.origins)} | "
        f"{start_date.isoformat()} -> {end_date.isoformat()} | "
        f"{args.min_nights}-{args.max_nights} nights | "
        f"Airlines: {', '.join(carriers_seen) or 'none'} | "
        f"Holidays: {args.holiday_country.upper()} | Found {len(trips)} trips in {elapsed:.2f}s"
    )
    if opportunities:
        print("\nHoliday long-weekend opportunities:")
        for opp in opportunities[:5]:
            print(
                f"  - {opp.name}: {opp.start_date.isoformat()} -> {opp.end_date.isoformat()} "
                f"({opp.total_days}d, {opp.leave_days} leave) [{opp.note}]"
            )
    print("")
    if not trips:
        print("No matching trips found.")
        return 0
    for idx, trip in enumerate(trips[: args.top], 1):
        print(_format_trip(idx, trip))
        print("")
    return 0


if __name__ == "__main__":
    sys.exit(main())
