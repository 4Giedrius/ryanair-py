#!/usr/bin/env python3
"""
Fast, timezone-accurate Ryanair flight optimizer.

Uses Ryanair's live route catalog and monthly `cheapestPerDay` endpoints to fetch
an entire month of outbound + inbound fares (with exact departure AND arrival local
timestamps) in a single HTTP request per route-month, then exhaustively pairs and
scores every valid round-trip and open-jaw itinerary across:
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
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

try:
    import holidays as holidays_lib
except ImportError:  # pragma: no cover - optional fallback when holidays isn't installed
    holidays_lib = None

from ryanair import DailyFare, DayBreakdown, RouteInfo, Ryanair, ScoredTrip

logger = logging.getLogger("flight_finder")

WARM_COUNTRIES: Set[str] = {
    "ES", "PT", "IT", "GR", "CY", "MT", "HR", "ME", "AL", "BG", "MA", "TR", "JO", "IL",
}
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
    "TIA", "TGD", "RIX", "TLL",
}

WEIGHT_PRESETS: Dict[str, Tuple[float, float, float]] = {
    "balanced": (0.38, 0.37, 0.25),
    "budget": (0.62, 0.23, 0.15),
    "leave": (0.22, 0.58, 0.20),
    "timing": (0.22, 0.23, 0.55),
}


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

    Each difference uses timestamps in the same local timezone:
      - total_away_hours: inbound.arrival (home) - outbound.departure (home)
      - destination_hours: inbound.departure (dest) - outbound.arrival (dest)
      - usable_dest_hours: overlap of [out_arr + 1h, in_dep - 2h] with 08:00-22:00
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

    # Penalties for harsh departures/arrivals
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

    # Bonuses for worker-friendly weekend flight times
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


def score_trip(
    outbound: DailyFare,
    inbound: DailyFare,
    route: RouteInfo,
    public_holidays: Dict[date, str],
    free_departure_after: Optional[time] = time(17, 0),
    free_arrival_before: Optional[time] = time(9, 0),
    weights: Tuple[float, float, float] = WEIGHT_PRESETS["balanced"],
) -> ScoredTrip:
    nights = (inbound.day - outbound.day).days
    total_price = round(outbound.price + inbound.price, 2)
    is_open_jaw = outbound.origin != inbound.destination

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
        booking_urls=build_ryanair_booking_urls(outbound, inbound),
    )


def find_holiday_opportunities(
    start_date: date,
    end_date: date,
    public_holidays: Dict[date, str],
) -> List[HolidayOpportunity]:
    """
    Identify optimal long-weekend windows for weekday public holidays in [start_date, end_date].
    Properly handles Monday (Fri before -> Mon), Tuesday (bridge Mon), Wednesday,
    Thursday (bridge Fri), Friday (Thu eve -> Sun), and adjacent clusters (e.g. Dec 25-26).
    """
    weekday_holidays = sorted(
        (d, name)
        for d, name in public_holidays.items()
        if start_date <= d <= end_date and d.weekday() < 5
    )
    if not weekday_holidays:
        return []

    # Cluster holidays separated by at most 2 calendar days (e.g., Dec 25 + Dec 26)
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
            # Extend cluster to enclosing weekend(s)
            win_start = first_h - timedelta(days=first_h.weekday())
            win_start = min(first_h, win_start - timedelta(days=2))  # previous Sat
            win_end = last_h + timedelta(days=(6 - last_h.weekday()))  # following Sun
            candidates.append((win_start, win_end, "Multi-holiday break"))
            # Tighter option starting at previous Friday evening
            fri_before = first_h - timedelta(days=(first_h.weekday() - 4) % 7 or 7)
            if first_h.weekday() <= 2:
                candidates.append((fri_before, win_end, "Fri eve to Sun"))
        else:
            wd = first_h.weekday()
            if wd == 0:  # Monday holiday
                candidates.append((first_h - timedelta(days=3), first_h, "3-day weekend (Fri eve -> Mon)"))
                candidates.append((first_h - timedelta(days=4), first_h, "4-day break (take Thu off)"))
            elif wd == 1:  # Tuesday holiday
                candidates.append((first_h - timedelta(days=4), first_h, "4-day weekend (bridge Mon)"))
            elif wd == 2:  # Wednesday holiday
                candidates.append((first_h - timedelta(days=5), first_h, "5-day break (take Mon-Tue off)"))
            elif wd == 3:  # Thursday holiday
                candidates.append((first_h, first_h + timedelta(days=3), "4-day weekend (bridge Fri)"))
            elif wd == 4:  # Friday holiday
                candidates.append((first_h - timedelta(days=1), first_h + timedelta(days=2), "3-day weekend (Thu eve -> Sun)"))

        for w_start, w_end, note in candidates:
            if w_start < start_date or w_end > end_date:
                continue
            if (w_start, w_end) in seen_windows:
                continue
            seen_windows.add((w_start, w_end))

            # Assume evening departure (18:00) on Friday/Thursday if noted, else morning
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

    opportunities.sort(
        key=lambda o: (o.leave_days, -o.total_days, o.start_date)
    )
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
        }

    @staticmethod
    def _deserialize_fare(item: dict) -> DailyFare:
        return DailyFare(
            origin=item["origin"],
            destination=item["destination"],
            day=date.fromisoformat(item["day"]),
            departure_time=datetime.fromisoformat(item["departure_time"]),
            arrival_time=datetime.fromisoformat(item["arrival_time"]),
            price=float(item["price"]),
            currency=item["currency"],
        )


class FlightFinder:
    def __init__(
        self,
        currency: str = "EUR",
        api: Optional[Ryanair] = None,
        cache_path: Optional[str] = None,
        cache_ttl_seconds: int = 1800,
        max_workers: int = 10,
    ):
        self.currency = currency.upper()
        self.api = api if api is not None else Ryanair(currency=self.currency)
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
        outbound_weekdays: Optional[Set[int]] = None,  # 0=Mon..6=Sun
        inbound_weekdays: Optional[Set[int]] = None,   # 0=Mon..6=Sun
        avoid_redeye: bool = False,
        free_departure_after: Optional[time] = time(17, 0),
        free_arrival_before: Optional[time] = time(9, 0),
        weights_preset: str = "balanced",
        sort_by: str = "overall",
        best_per_destination: bool = False,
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

        # 1. Fetch active routes per origin concurrently
        routes_by_origin: Dict[str, List[RouteInfo]] = {}
        route_meta: Dict[str, RouteInfo] = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=self.max_workers) as ex:
            future_map = {ex.submit(self.api.get_routes, orig): orig for orig in norm_origins}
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

        # 2. Fetch monthly roundTrip cheapestPerDay fares concurrently
        months = iter_months_in_range(start_date, end_date)
        fetch_tasks = [
            (orig, r.destination, m)
            for orig, routes in routes_by_origin.items()
            for r in routes
            for m in months
        ]

        outbound_by_dest: Dict[str, List[DailyFare]] = {}
        inbound_by_dest: Dict[str, List[DailyFare]] = {}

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

        # 3. Load public holidays dynamically
        public_holidays = get_public_holidays(holiday_country, start_date, end_date)
        opportunities = find_holiday_opportunities(start_date, end_date, public_holidays)
        weights = WEIGHT_PRESETS.get(weights_preset, WEIGHT_PRESETS["balanced"])

        # 4. Exhaustively pair every outbound leg with every valid inbound leg
        trips: List[ScoredTrip] = []
        for dest, out_fares in outbound_by_dest.items():
            in_fares = inbound_by_dest.get(dest)
            if not in_fares:
                continue
            route = route_meta[dest]
            for out_f in out_fares:
                if outbound_weekdays is not None and out_f.day.weekday() not in outbound_weekdays:
                    continue
                if avoid_redeye and out_f.departure_time.time() < time(6, 30):
                    continue
                for in_f in in_fares:
                    if in_f.day < out_f.day:
                        continue
                    nights = (in_f.day - out_f.day).days
                    if nights < min_nights or nights > max_nights:
                        continue
                    if not allow_open_jaw and out_f.origin != in_f.destination:
                        continue
                    if inbound_weekdays is not None and in_f.day.weekday() not in inbound_weekdays:
                        continue
                    if avoid_redeye and in_f.departure_time.time() < time(6, 30):
                        continue
                    if in_f.departure_time <= out_f.arrival_time + timedelta(hours=3):
                        continue
                    if max_price is not None and (out_f.price + in_f.price) > max_price:
                        continue

                    scored = score_trip(
                        outbound=out_f,
                        inbound=in_f,
                        route=route,
                        public_holidays=public_holidays,
                        free_departure_after=free_departure_after,
                        free_arrival_before=free_arrival_before,
                        weights=weights,
                    )
                    if max_leave_days is not None and scored.leave_days > max_leave_days:
                        continue
                    trips.append(scored)

        # 5. Sort & optionally deduplicate to best trip per destination
        self._sort_trips(trips, sort_by)
        if best_per_destination:
            seen_dest: Set[str] = set()
            deduped: List[ScoredTrip] = []
            for trip in trips:
                dest_code = trip.outbound.destination
                if dest_code in seen_dest:
                    continue
                seen_dest.add(dest_code)
                deduped.append(trip)
            trips = deduped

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
    # User passes 1=Mon..7=Sun comma-separated
    return {(int(tok) - 1) % 7 for tok in raw.split(",") if tok.strip()}


def _format_trip(idx: int, trip: ScoredTrip) -> str:
    open_jaw_tag = " [OPEN-JAW]" if trip.is_open_jaw else ""
    out_dt = trip.outbound.departure_time
    out_arr = trip.outbound.arrival_time
    in_dt = trip.inbound.departure_time
    in_arr = trip.inbound.arrival_time
    hol = f" | Holidays: {', '.join(dict.fromkeys(trip.public_holidays_used))}" if trip.public_holidays_used else ""
    return (
        f"{idx:2d}. {trip.city_name} ({trip.outbound.destination}, {trip.country_code}){open_jaw_tag} "
        f"— {trip.total_price:.2f} {trip.currency} | Score {trip.overall_score:.1f} "
        f"(P:{trip.price_score:.0f} L:{trip.leave_score:.0f} T:{trip.timing_score:.0f})\n"
        f"    {trip.leave_days} leave day(s) | {trip.nights} nights | "
        f"{trip.usable_dest_days:.1f} usable days | {trip.price_per_usable_day:.0f} {trip.currency}/day{hol}\n"
        f"    OUT: {trip.outbound.origin} {out_dt.strftime('%Y-%m-%d %a %H:%M')} -> "
        f"{trip.outbound.destination} {out_arr.strftime('%H:%M')} ({trip.outbound.price:.2f} {trip.currency})\n"
        f"    IN : {trip.inbound.origin} {in_dt.strftime('%Y-%m-%d %a %H:%M')} -> "
        f"{trip.inbound.destination} {in_arr.strftime('%H:%M')} ({trip.inbound.price:.2f} {trip.currency})"
    )


def main(argv: Optional[Sequence[str]] = None) -> int:
    today = date.today()
    parser = argparse.ArgumentParser(
        description="Fast Ryanair deal, timing & holiday-leave optimizer"
    )
    parser.add_argument("--origins", nargs="+", default=["VNO", "KUN"], help="Origin IATA codes")
    parser.add_argument(
        "--start",
        default=(today + timedelta(days=7)).isoformat(),
        help="Start date (YYYY-MM-DD)",
    )
    parser.add_argument(
        "--end",
        default=(today + timedelta(days=75)).isoformat(),
        help="End date (YYYY-MM-DD)",
    )
    parser.add_argument("--min-nights", type=int, default=2)
    parser.add_argument("--max-nights", type=int, default=5)
    parser.add_argument("--max-price", type=float, default=200.0)
    parser.add_argument("--max-leave-days", type=int, default=None)
    parser.add_argument(
        "--preset",
        choices=["all", "warm", "islands", "cities"],
        default="all",
    )
    parser.add_argument("--destinations", nargs="*", default=None, help="Airport or country codes")
    parser.add_argument("--exclude", nargs="*", default=None, help="Airport codes to exclude")
    parser.add_argument("--no-open-jaw", action="store_true")
    parser.add_argument("--holiday-country", default="LT")
    parser.add_argument("--currency", default="EUR")
    parser.add_argument("--outbound-weekdays", default=None, help="e.g. 4,5,6 (1=Mon..7=Sun)")
    parser.add_argument("--inbound-weekdays", default=None, help="e.g. 7,1 (1=Mon..7=Sun)")
    parser.add_argument("--avoid-redeye", action="store_true")
    parser.add_argument("--free-departure-after", default="17:00", help="HH:MM or off")
    parser.add_argument("--free-arrival-before", default="09:00", help="HH:MM or off")
    parser.add_argument(
        "--weights",
        choices=list(WEIGHT_PRESETS.keys()),
        default="balanced",
    )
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
        )
    finally:
        finder.close()
    elapsed = time_module.perf_counter() - t0

    print(
        f"Origins: {', '.join(o.upper() for o in args.origins)} | "
        f"{start_date.isoformat()} -> {end_date.isoformat()} | "
        f"{args.min_nights}-{args.max_nights} nights | "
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
