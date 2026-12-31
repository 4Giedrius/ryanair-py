from dataclasses import dataclass, field
from datetime import date, datetime
from typing import List, Optional, Tuple


@dataclass
class Flight:
    departureTime: datetime
    flightNumber: str
    price: float
    currency: str
    origin: str
    originFull: str
    destination: str
    destinationFull: str


@dataclass
class Trip:
    totalPrice: float
    outbound: Flight
    inbound: Flight


@dataclass
class RouteInfo:
    origin: str
    destination: str
    destination_name: str
    city_name: str
    country_code: str
    country_name: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    schengen: Optional[bool] = None


@dataclass
class DailyFare:
    origin: str
    destination: str
    day: date
    departure_time: datetime
    arrival_time: datetime
    price: Optional[float]
    currency: str
    carrier_code: str = "FR"
    carrier_name: str = "Ryanair"
    flight_number: Optional[str] = None


@dataclass
class DayBreakdown:
    day: date
    kind: str  # "weekend" | "holiday" | "leave" | "free_departure" | "free_arrival"
    holiday_name: Optional[str] = None


@dataclass
class PriceRating:
    verdict: str  # "great" | "good" | "typical" | "expensive" | "unknown"
    cheaper_than: int
    delta_pct: int
    median: Optional[float]
    sample_count: int


@dataclass
class ScoredTrip:
    outbound: DailyFare
    inbound: DailyFare
    destination_name: str
    city_name: str
    country_code: str
    country_name: str
    is_open_jaw: bool
    total_price: float
    currency: str
    nights: int
    total_away_hours: float
    destination_hours: float
    usable_dest_hours: float
    usable_dest_days: float
    leave_days: int
    public_holidays_used: List[str]
    day_breakdown: List[DayBreakdown]
    efficiency_ratio: float
    price_per_usable_day: float
    price_score: float
    leave_score: float
    timing_score: float
    overall_score: float
    booking_urls: List[str]
    outbound_carrier_code: str = "FR"
    outbound_carrier_name: str = "Ryanair"
    inbound_carrier_code: str = "FR"
    inbound_carrier_name: str = "Ryanair"
    is_mixed_airline: bool = False
    source: str = "ryanair"
    booking_links: List[Tuple[str, str]] = field(default_factory=list)
    metro_key: str = ""
    metro_name: str = ""
    is_dest_airport_swap: bool = False
    price_rating: Optional[PriceRating] = None
