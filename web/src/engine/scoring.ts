import {
  addDaysIso,
  addHoursWallDateTime,
  diffDaysIso,
  diffHoursWallDateTime,
  formatWallDateTime,
  parseTimeMinutes,
  parseWallDate,
  timeMinutesFromDateTime,
  wallDateTimeToUtcMs,
  weekdayMon0,
} from "./datetime";
import { getMetroInfo } from "./metro";
import { getHistoricalPrices, loadPriceHistory, ratePrice } from "./pricing";
import type {
  BookingLink,
  DailyFare,
  DayBreakdown,
  DestinationPreset,
  FareMatrix,
  OneDayDeparture,
  RouteInfo,
  ScoredTrip,
  SearchFilterParams,
  SortBy,
  WeightsPreset,
} from "./types";

export const WARM_COUNTRIES = new Set([
  "ES", "PT", "IT", "GR", "CY", "MT", "HR", "ME", "AL", "BG", "MA", "TR", "JO", "IL",
]);

export const SOUTHERN_FRANCE_AIRPORTS = new Set([
  "NCE", "MRS", "TLS", "MPL", "CCF", "PGF", "BIA", "AJA", "BZR", "FNI",
]);

export const ISLAND_AIRPORTS = new Set([
  "PMI", "IBZ", "MAH", "LPA", "TFS", "TFN", "ACE", "FUE", "SPC",
  "CTA", "PMO", "TPS", "CAG", "OLB", "AHO", "SUF", "REG",
  "HER", "CHQ", "RHO", "CFU", "ZTH", "KGS", "JTR", "JMK", "SKG",
  "LCA", "PFO", "MLA", "FNC", "PDL", "TER", "BIA", "AJA",
]);

export const CITY_BREAK_AIRPORTS = new Set([
  "BCN", "MAD", "SVQ", "VLC", "AGP", "LIS", "OPO", "FCO", "CIA", "MXP", "BGY",
  "VCE", "TSF", "BLQ", "PSA", "NAP", "VIE", "PRG", "BUD", "KRK", "GDN", "WAW",
  "WMI", "WRO", "BER", "CGN", "HHN", "NRN", "NUE", "DUB", "STN", "LTN", "MAN",
  "EDI", "BRS", "LPL", "BHX", "BVA", "CRL", "EIN", "CPH", "BLL", "ARN", "OSL",
  "TRF", "GOT", "HEL", "ATH", "MLA", "SOF", "OTP", "ZAG", "DBV", "SPU", "ZAD",
  "TIA", "TGD", "RIX", "TLL", "AMS", "CDG", "ZRH", "GVA", "BRU", "IST", "DTM",
  "NCE", "KUT",
]);

export interface AirlineGroupInfo {
  key: string;
  label: string;
  short: string;
  badgeClass: string;
}

const AIRLINE_GROUP_MAP: Record<string, AirlineGroupInfo> = {
  FR: { key: "ryanair", label: "Ryanair", short: "FR", badgeClass: "bg-blue-100 text-[#073590] border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800" },
  RK: { key: "ryanair", label: "Ryanair", short: "FR", badgeClass: "bg-blue-100 text-[#073590] border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800" },
  RR: { key: "ryanair", label: "Ryanair", short: "FR", badgeClass: "bg-blue-100 text-[#073590] border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800" },
  LW: { key: "ryanair", label: "Ryanair", short: "FR", badgeClass: "bg-blue-100 text-[#073590] border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800" },
  W6: { key: "wizz", label: "Wizz Air", short: "W6", badgeClass: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-200 dark:border-fuchsia-800" },
  W4: { key: "wizz", label: "Wizz Air", short: "W4", badgeClass: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-200 dark:border-fuchsia-800" },
  W9: { key: "wizz", label: "Wizz Air", short: "W9", badgeClass: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-200 dark:border-fuchsia-800" },
  BT: { key: "airbaltic", label: "airBaltic", short: "BT", badgeClass: "bg-lime-100 text-lime-900 border-lime-300 dark:bg-lime-950/60 dark:text-lime-200 dark:border-lime-800" },
  DY: { key: "norwegian", label: "Norwegian", short: "DY", badgeClass: "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800" },
  D8: { key: "norwegian", label: "Norwegian", short: "D8", badgeClass: "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800" },
  U2: { key: "easyjet", label: "easyJet", short: "U2", badgeClass: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800" },
  EC: { key: "easyjet", label: "easyJet", short: "EC", badgeClass: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800" },
  DS: { key: "easyjet", label: "easyJet", short: "DS", badgeClass: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800" },
  VY: { key: "vueling", label: "Vueling", short: "VY", badgeClass: "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800" },
  HV: { key: "transavia", label: "Transavia", short: "HV", badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800" },
  TO: { key: "transavia", label: "Transavia", short: "TO", badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800" },
  SK: { key: "sas", label: "SAS", short: "SK", badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800" },
  AY: { key: "finnair", label: "Finnair", short: "AY", badgeClass: "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800" },
  LO: { key: "lot", label: "LOT", short: "LO", badgeClass: "bg-blue-100 text-blue-900 border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800" },
  EW: { key: "eurowings", label: "Eurowings", short: "EW", badgeClass: "bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-950/60 dark:text-pink-200 dark:border-pink-800" },
  LX: { key: "swiss", label: "SWISS", short: "LX", badgeClass: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-200 dark:border-red-800" },
  OS: { key: "austrian", label: "Austrian", short: "OS", badgeClass: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-200 dark:border-red-800" },
  SN: { key: "brussels", label: "Brussels Airlines", short: "SN", badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800" },
  TK: { key: "turkish", label: "Turkish Airlines", short: "TK", badgeClass: "bg-rose-100 text-rose-900 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800" },
  PC: { key: "pegasus", label: "Pegasus", short: "PC", badgeClass: "bg-yellow-100 text-yellow-900 border-yellow-300 dark:bg-yellow-950/60 dark:text-yellow-200 dark:border-yellow-800" },
};

export function getAirlineGroup(carrierCode: string, fallbackName?: string): AirlineGroupInfo {
  const code = (carrierCode || "FR").toUpperCase();
  const known = AIRLINE_GROUP_MAP[code];
  if (known) return known;
  return {
    key: code.toLowerCase(),
    label: fallbackName || code,
    short: code,
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700",
  };
}

export function getTripAirlineFilterKey(trip: ScoredTrip): string {
  const outKey = getAirlineGroup(trip.outboundCarrierCode, trip.outboundCarrierName).key;
  const inKey = getAirlineGroup(trip.inboundCarrierCode, trip.inboundCarrierName).key;
  return outKey === inKey ? outKey : "mixed";
}

export const WEIGHT_PRESETS: Record<WeightsPreset, [number, number, number]> = {
  balanced: [0.38, 0.37, 0.25],
  budget: [0.62, 0.23, 0.15],
  leave: [0.22, 0.58, 0.2],
  timing: [0.22, 0.23, 0.55],
};

function clamp(v: number, low = 0, high = 100): number {
  return Math.max(low, Math.min(high, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function countryCodeToFlag(countryCode: string): string {
  const cc = (countryCode || "").toUpperCase();
  if (cc.length !== 2) return "✈️";
  const a = cc.charCodeAt(0);
  const b = cc.charCodeAt(1);
  if (a < 65 || a > 90 || b < 65 || b > 90) return "✈️";
  return String.fromCodePoint(127397 + a, 127397 + b);
}

export function currencySymbol(currency: string): string {
  switch ((currency || "EUR").toUpperCase()) {
    case "EUR":
      return "€";
    case "GBP":
      return "£";
    case "PLN":
      return "zł";
    case "USD":
      return "$";
    default:
      return currency;
  }
}

export function formatMoney(amount: number, currency: string): string {
  const sym = currencySymbol(currency);
  const rounded = Math.round(amount);
  return sym === "zł" ? `${rounded} ${sym}` : `${sym}${rounded}`;
}

export function matchesDestinationPreset(
  route: RouteInfo,
  preset: DestinationPreset
): boolean {
  if (preset === "all") return true;
  if (preset === "warm") {
    return (
      WARM_COUNTRIES.has(route.countryCode) ||
      SOUTHERN_FRANCE_AIRPORTS.has(route.destination)
    );
  }
  if (preset === "islands") return ISLAND_AIRPORTS.has(route.destination);
  if (preset === "cities") return CITY_BREAK_AIRPORTS.has(route.destination);
  return true;
}

export function calculateLeaveDays(
  outboundDepartureIso: string,
  inboundArrivalIso: string,
  publicHolidays: Record<string, string>,
  freeDepartureAfter: string | null = "17:00",
  freeArrivalBefore: string | null = "09:00"
): { leaveDays: number; publicHolidaysUsed: string[]; dayBreakdown: DayBreakdown[] } {
  const firstDay = outboundDepartureIso.slice(0, 10);
  const lastDay = inboundArrivalIso.slice(0, 10);
  if (lastDay < firstDay) {
    return { leaveDays: 0, publicHolidaysUsed: [], dayBreakdown: [] };
  }

  const freeDepMin = freeDepartureAfter ? parseTimeMinutes(freeDepartureAfter) : null;
  const freeArrMin = freeArrivalBefore ? parseTimeMinutes(freeArrivalBefore) : null;
  const outMin = timeMinutesFromDateTime(outboundDepartureIso);
  const inArrMin = timeMinutesFromDateTime(inboundArrivalIso);

  let leaveDays = 0;
  const publicHolidaysUsed: string[] = [];
  const dayBreakdown: DayBreakdown[] = [];

  let cur = firstDay;
  while (cur <= lastDay) {
    const wd = weekdayMon0(cur);
    const holidayName = publicHolidays[cur];

    if (wd >= 5) {
      dayBreakdown.push({ day: cur, kind: "weekend", holidayName });
    } else if (holidayName) {
      dayBreakdown.push({ day: cur, kind: "holiday", holidayName });
      publicHolidaysUsed.push(holidayName);
    } else if (firstDay === lastDay) {
      if (freeDepMin !== null && outMin >= freeDepMin) {
        dayBreakdown.push({ day: cur, kind: "free_departure" });
      } else {
        leaveDays += 1;
        dayBreakdown.push({ day: cur, kind: "leave" });
      }
    } else if (cur === firstDay && freeDepMin !== null && outMin >= freeDepMin) {
      dayBreakdown.push({ day: cur, kind: "free_departure" });
    } else if (cur === lastDay && freeArrMin !== null && inArrMin < freeArrMin) {
      dayBreakdown.push({ day: cur, kind: "free_arrival" });
    } else {
      leaveDays += 1;
      dayBreakdown.push({ day: cur, kind: "leave" });
    }

    cur = addDaysIso(cur, 1);
  }

  return { leaveDays, publicHolidaysUsed, dayBreakdown };
}

export function calculateTimingMetrics(
  outbound: DailyFare,
  inbound: DailyFare,
  nights: number
): {
  totalAwayHours: number;
  destinationHours: number;
  usableDestHours: number;
  usableDestDays: number;
  timingScore: number;
} {
  const totalAwayHours = Math.max(
    0,
    diffHoursWallDateTime(outbound.departureTime, inbound.arrivalTime)
  );
  const destinationHours = Math.max(
    0,
    diffHoursWallDateTime(outbound.arrivalTime, inbound.departureTime)
  );

  const usableStartIso = addHoursWallDateTime(outbound.arrivalTime, 1);
  const usableEndIso = addHoursWallDateTime(inbound.departureTime, -2);
  const usableStartMs = wallDateTimeToUtcMs({
    ...parseWallDate(usableStartIso),
    hour: Math.floor(timeMinutesFromDateTime(usableStartIso) / 60),
    minute: timeMinutesFromDateTime(usableStartIso) % 60,
    second: 0,
  });
  const usableEndMs = wallDateTimeToUtcMs({
    ...parseWallDate(usableEndIso),
    hour: Math.floor(timeMinutesFromDateTime(usableEndIso) / 60),
    minute: timeMinutesFromDateTime(usableEndIso) % 60,
    second: 0,
  });

  let usableDestHours = 0;
  if (usableEndMs > usableStartMs) {
    let cur = usableStartIso.slice(0, 10);
    const endDay = usableEndIso.slice(0, 10);
    while (cur <= endDay) {
      const p = parseWallDate(cur);
      const winStart = wallDateTimeToUtcMs({ ...p, hour: 8, minute: 0, second: 0 });
      const winEnd = wallDateTimeToUtcMs({ ...p, hour: 22, minute: 0, second: 0 });
      const ovStart = Math.max(usableStartMs, winStart);
      const ovEnd = Math.min(usableEndMs, winEnd);
      if (ovEnd > ovStart) {
        usableDestHours += (ovEnd - ovStart) / 3_600_000;
      }
      cur = addDaysIso(cur, 1);
    }
  }

  const usableDestDays = usableDestHours / 14;
  const expectedHours = Math.max(1, (nights + 0.5) * 11.5);
  let score = Math.min(100, (usableDestHours / expectedHours) * 82 + 15);

  const outDepMin = timeMinutesFromDateTime(outbound.departureTime);
  const outArrMin = timeMinutesFromDateTime(outbound.arrivalTime);
  const inDepMin = timeMinutesFromDateTime(inbound.departureTime);
  const inArrMin = timeMinutesFromDateTime(inbound.arrivalTime);

  if (outDepMin < 360) score -= 18;
  else if (outDepMin < 405) score -= 8;

  if (outArrMin >= 1410 || outArrMin < 300) score -= 12;

  if (inDepMin < 390) score -= 18;
  else if (inDepMin < 450) score -= 8;

  if (inArrMin >= 30 && inArrMin < 270) score -= 12;

  if (weekdayMon0(outbound.departureTime) < 5 && outDepMin >= 1050 && outDepMin <= 1290) {
    score += 8;
  }
  if (weekdayMon0(inbound.arrivalTime) === 6 && inArrMin >= 900 && inArrMin <= 1350) {
    score += 8;
  }

  return {
    totalAwayHours: round2(totalAwayHours),
    destinationHours: round2(destinationHours),
    usableDestHours: round2(usableDestHours),
    usableDestDays: round2(usableDestDays),
    timingScore: round1(clamp(score)),
  };
}

export function buildBookingUrls(outbound: DailyFare, inbound: DailyFare): string[] {
  const base = "https://www.ryanair.com/ie/en/trip/flights/select";
  if (outbound.origin === inbound.destination && outbound.destination === inbound.origin) {
    return [
      `${base}?adults=1&teens=0&children=0&infants=0&dateOut=${outbound.day}&dateIn=${inbound.day}&isConnectedFlight=false&discount=0&promoCode=&isReturn=true&originIata=${outbound.origin}&destinationIata=${outbound.destination}`,
    ];
  }
  return [
    `${base}?adults=1&teens=0&children=0&infants=0&dateOut=${outbound.day}&isConnectedFlight=false&discount=0&promoCode=&isReturn=false&originIata=${outbound.origin}&destinationIata=${outbound.destination}`,
    `${base}?adults=1&teens=0&children=0&infants=0&dateOut=${inbound.day}&isConnectedFlight=false&discount=0&promoCode=&isReturn=false&originIata=${inbound.origin}&destinationIata=${inbound.destination}`,
  ];
}

function googleFlightsUrl(
  origin: string,
  destination: string,
  outDay: string,
  currency: string,
  inDay?: string
): string {
  const cur = (currency || "EUR").toUpperCase();
  const q = inDay
    ? `Flights from ${origin} to ${destination} on ${outDay} returning ${inDay}`
    : `Flights from ${origin} to ${destination} on ${outDay} one way`;
  return `https://www.google.com/travel/flights?hl=en&curr=${cur}&q=${encodeURIComponent(q)}`;
}

export function oneWayBookingLink(leg: DailyFare, direction: "Out" | "Back"): BookingLink {
  const group = getAirlineGroup(leg.carrierCode, leg.carrierName).key;
  if (group === "ryanair") {
    return {
      label: `Book ${direction} (Ryanair)`,
      url: `https://www.ryanair.com/ie/en/trip/flights/select?adults=1&teens=0&children=0&infants=0&dateOut=${leg.day}&isConnectedFlight=false&discount=0&promoCode=&isReturn=false&originIata=${leg.origin}&destinationIata=${leg.destination}`,
      kind: "direct",
    };
  }
  if (group === "wizz") {
    return {
      label: `Book ${direction} (Wizz Air)`,
      url: `https://wizzair.com/en-gb/booking/select-flight/${leg.origin}/${leg.destination}/${leg.day}/null/1/0/0/null`,
      kind: "direct",
    };
  }
  if (group === "airbaltic") {
    return {
      label: `Book ${direction} (airBaltic)`,
      url: `https://www.airbaltic.com/en/book-flight?originCode=${leg.origin}&destinCode=${leg.destination}&departureDate=${leg.day}&tripType=oneway&numAdt=1`,
      kind: "direct",
    };
  }
  if (group === "norwegian") {
    const d = parseWallDate(leg.day);
    const dMonth = `${d.year}${String(d.month).padStart(2, "0")}`;
    return {
      label: `Book ${direction} (Norwegian)`,
      url: `https://www.norwegian.com/en/ipc/availability/avaday?D_City=${leg.origin}&A_City=${leg.destination}&D_Day=${String(d.day).padStart(2, "0")}&D_Month=${dMonth}&TripType=1&AdultCount=1`,
      kind: "direct",
    };
  }
  if (group === "easyjet") {
    return {
      label: `Book ${direction} (easyJet)`,
      url: `https://www.easyjet.com/en/buy/flights?dep=${leg.origin}&dest=${leg.destination}&dd=${leg.day}&apax=1`,
      kind: "direct",
    };
  }
  return {
    label: `${direction} · Google Flights`,
    url: googleFlightsUrl(leg.origin, leg.destination, leg.day, leg.currency),
    kind: "google",
  };
}

export function buildBookingLinks(
  outbound: DailyFare,
  inbound: DailyFare,
  _providerBookingUrl?: string
): BookingLink[] {
  const outGroup = getAirlineGroup(outbound.carrierCode, outbound.carrierName).key;
  const inGroup = getAirlineGroup(inbound.carrierCode, inbound.carrierName).key;
  const samePair =
    outbound.origin === inbound.destination && outbound.destination === inbound.origin;

  if (samePair && outGroup === inGroup) {
    if (outGroup === "ryanair") {
      return [
        {
          label: "Book on Ryanair",
          url: buildBookingUrls(outbound, inbound)[0],
          kind: "direct",
        },
      ];
    }
    if (outGroup === "wizz") {
      return [
        {
          label: "Book on Wizz Air",
          url: `https://wizzair.com/en-gb/booking/select-flight/${outbound.origin}/${outbound.destination}/${outbound.day}/${inbound.day}/1/0/0/null`,
          kind: "direct",
        },
      ];
    }
    if (outGroup === "airbaltic") {
      return [
        {
          label: "Book on airBaltic",
          url: `https://www.airbaltic.com/en/book-flight?originCode=${outbound.origin}&destinCode=${outbound.destination}&departureDate=${outbound.day}&returnDate=${inbound.day}&tripType=roundtrip&numAdt=1`,
          kind: "direct",
        },
      ];
    }
    if (outGroup === "norwegian") {
      const dOut = parseWallDate(outbound.day);
      const dIn = parseWallDate(inbound.day);
      const dMonth = `${dOut.year}${String(dOut.month).padStart(2, "0")}`;
      const rMonth = `${dIn.year}${String(dIn.month).padStart(2, "0")}`;
      return [
        {
          label: "Book on Norwegian",
          url: `https://www.norwegian.com/en/ipc/availability/avaday?D_City=${outbound.origin}&A_City=${outbound.destination}&D_Day=${String(dOut.day).padStart(2, "0")}&D_Month=${dMonth}&R_Day=${String(dIn.day).padStart(2, "0")}&R_Month=${rMonth}&TripType=2&AdultCount=1`,
          kind: "direct",
        },
      ];
    }
    if (outGroup === "easyjet") {
      return [
        {
          label: "Book on easyJet",
          url: `https://www.easyjet.com/en/buy/flights?dep=${outbound.origin}&dest=${outbound.destination}&dd=${outbound.day}&rd=${inbound.day}&apax=1`,
          kind: "direct",
        },
      ];
    }
    return [
      {
        label: "Google Flights",
        url: googleFlightsUrl(
          outbound.origin,
          outbound.destination,
          outbound.day,
          outbound.currency,
          inbound.day
        ),
        kind: "google",
      },
    ];
  }

  return [
    oneWayBookingLink(outbound, "Out"),
    oneWayBookingLink(inbound, "Back"),
  ];
}

export function scoreTrip(
  outbound: DailyFare,
  inbound: DailyFare,
  route: RouteInfo,
  publicHolidays: Record<string, string>,
  options: {
    freeDepartureAfter?: string | null;
    freeArrivalBefore?: string | null;
    weights?: [number, number, number];
    totalPriceOverride?: number;
    source?: "ryanair" | "kiwi";
    providerBookingUrl?: string;
    coords?: { lat: number; lng: number } | null;
  } = {}
): ScoredTrip {
  const nights = diffDaysIso(outbound.day, inbound.day);
  const totalPrice =
    options.totalPriceOverride !== undefined
      ? round2(options.totalPriceOverride)
      : round2((outbound.price ?? 0) + (inbound.price ?? 0));
  const isOpenJaw = outbound.origin !== inbound.destination;
  const isDestAirportSwap = outbound.destination !== inbound.origin;
  const outCarrierCode = (outbound.carrierCode || "FR").toUpperCase();
  const inCarrierCode = (inbound.carrierCode || "FR").toUpperCase();
  const isMixedAirline = outCarrierCode !== inCarrierCode;
  const metro = getMetroInfo(outbound.destination, route.cityName, route.countryCode);

  const freeDep = options.freeDepartureAfter === undefined ? "17:00" : options.freeDepartureAfter;
  const freeArr = options.freeArrivalBefore === undefined ? "09:00" : options.freeArrivalBefore;
  const [wPrice, wLeave, wTiming] = options.weights || WEIGHT_PRESETS.balanced;

  const { leaveDays, publicHolidaysUsed, dayBreakdown } = calculateLeaveDays(
    outbound.departureTime,
    inbound.arrivalTime,
    publicHolidays,
    freeDep,
    freeArr
  );

  const timing = calculateTimingMetrics(outbound, inbound, nights);
  const pricePerUsableDay = round2(totalPrice / Math.max(0.5, timing.usableDestDays));

  const priceScore = round1(
    0.6 * clamp(100 - ((totalPrice - 30) * 100) / 270) +
      0.4 * clamp(100 - ((pricePerUsableDay - 15) * 100) / 85)
  );

  let leaveScore: number;
  let efficiencyRatio: number;
  if (leaveDays === 0) {
    leaveScore = round1(Math.min(100, 88 + timing.usableDestDays * 4));
    efficiencyRatio = timing.usableDestDays > 0 ? Infinity : 0;
  } else {
    leaveScore = round1(clamp((timing.usableDestDays / leaveDays) * 28 - leaveDays * 4));
    efficiencyRatio = round2(timing.usableDestDays / leaveDays);
  }

  const overallScore = round1(
    wPrice * priceScore + wLeave * leaveScore + wTiming * timing.timingScore
  );

  const bookingLinks = buildBookingLinks(outbound, inbound, options.providerBookingUrl);

  return {
    id: `${outCarrierCode}-${inCarrierCode}-${outbound.origin}-${outbound.destination}-${outbound.departureTime}-${inbound.origin}-${inbound.departureTime}-${inbound.destination}`,
    outbound,
    inbound,
    destinationName: route.destinationName,
    cityName: route.cityName,
    metroKey: metro.key,
    metroName: metro.name,
    countryCode: route.countryCode,
    countryName: route.countryName,
    isOpenJaw,
    isDestAirportSwap,
    isMixedAirline,
    outboundCarrierCode: outCarrierCode,
    outboundCarrierName: outbound.carrierName || outCarrierCode,
    inboundCarrierCode: inCarrierCode,
    inboundCarrierName: inbound.carrierName || inCarrierCode,
    source: options.source || "ryanair",
    totalPrice,
    currency: outbound.currency,
    nights,
    totalAwayHours: timing.totalAwayHours,
    destinationHours: timing.destinationHours,
    usableDestHours: timing.usableDestHours,
    usableDestDays: timing.usableDestDays,
    leaveDays,
    publicHolidaysUsed,
    dayBreakdown,
    efficiencyRatio,
    pricePerUsableDay,
    priceScore,
    leaveScore,
    timingScore: timing.timingScore,
    overallScore,
    latitude: options.coords?.lat ?? route.latitude ?? null,
    longitude: options.coords?.lng ?? route.longitude ?? null,
    bookingUrls: bookingLinks.map((l) => l.url),
    bookingLinks,
  };
}

export function sortTrips(trips: ScoredTrip[], sortBy: SortBy): ScoredTrip[] {
  const copy = [...trips];
  copy.sort((a, b) => {
    switch (sortBy) {
      case "price":
        return a.totalPrice - b.totalPrice || a.leaveDays - b.leaveDays || b.overallScore - a.overallScore;
      case "leave":
        return a.leaveDays - b.leaveDays || b.usableDestDays - a.usableDestDays || a.totalPrice - b.totalPrice;
      case "value":
        return a.pricePerUsableDay - b.pricePerUsableDay || a.leaveDays - b.leaveDays || a.totalPrice - b.totalPrice;
      case "timing":
        return b.timingScore - a.timingScore || a.totalPrice - b.totalPrice || a.leaveDays - b.leaveDays;
      case "date":
        return a.outbound.departureTime.localeCompare(b.outbound.departureTime) || a.totalPrice - b.totalPrice;
      case "overall":
      default:
        return b.overallScore - a.overallScore || a.totalPrice - b.totalPrice || a.leaveDays - b.leaveDays;
    }
  });
  return copy;
}

export function buildTripsFromMatrix(
  matrix: FareMatrix,
  params: SearchFilterParams,
  publicHolidays: Record<string, string>,
  includeHistory = true
): {
  allTrips: ScoredTrip[];
  displayedTrips: ScoredTrip[];
  byGroup: Record<string, ScoredTrip[]>;
  byDestination: Record<string, ScoredTrip[]>;
  outboundLegsByGroup: Record<string, DailyFare[]>;
  inboundLegsByGroup: Record<string, DailyFare[]>;
  airlineCounts: Record<string, { label: string; count: number; badgeClass: string }>;
} {
  const includeSet = new Set(params.includedDestinations.map((c) => c.toUpperCase()));
  const excludeSet = new Set(params.excludedDestinations.map((c) => c.toUpperCase()));
  const originSet = new Set(params.origins.map((c) => c.toUpperCase()));
  const outWeekSet = params.outboundWeekdays.length > 0 ? new Set(params.outboundWeekdays) : null;
  const inWeekSet = params.inboundWeekdays.length > 0 ? new Set(params.inboundWeekdays) : null;
  const selectedAirlines = new Set(params.selectedAirlines.map((s) => s.toLowerCase()));
  const weights = WEIGHT_PRESETS[params.weightsPreset] || WEIGHT_PRESETS.balanced;

  const effStart = params.activeWindow ? params.activeWindow.startDate : params.startDate;
  const effEnd = params.activeWindow ? params.activeWindow.endDate : params.endDate;
  const minNights = params.activeWindow ? Math.max(1, diffDaysIso(effStart, effEnd) - 1) : params.minNights;
  const maxNights = params.activeWindow ? diffDaysIso(effStart, effEnd) + 1 : params.maxNights;

  const allowCross = params.allowCrossAirline;
  const allowMetro = params.allowMetroPairing;

  // Merge Ryanair per-dest legs + unified Kiwi one-way legs
  const rawOutByDest: Record<string, DailyFare[]> = {};
  const rawInByDest: Record<string, DailyFare[]> = {};
  for (const [dest, list] of Object.entries(matrix.outboundByDest)) {
    rawOutByDest[dest] = [...list];
  }
  for (const [dest, list] of Object.entries(matrix.inboundByDest)) {
    rawInByDest[dest] = [...list];
  }
  if (params.includeOtherAirlines) {
    for (const f of matrix.outboundLegs || []) {
      (rawOutByDest[f.destination] ||= []).push(f);
    }
    for (const f of matrix.inboundLegs || []) {
      (rawInByDest[f.origin] ||= []).push(f);
    }
  }

  // Deduplicate and group legs by metro city (when allowMetro=true) or exact airport
  const outboundByGroup: Record<string, DailyFare[]> = {};
  const inboundByGroup: Record<string, DailyFare[]> = {};
  const outDedup = new Map<string, Map<string, DailyFare>>();
  const inDedup = new Map<string, Map<string, DailyFare>>();

  for (const [dest, fares] of Object.entries(rawOutByDest)) {
    if (excludeSet.has(dest) || originSet.has(dest)) continue;
    const route = matrix.routeMeta[dest];
    if (!route) continue;
    if (includeSet.size > 0) {
      if (!includeSet.has(dest) && !includeSet.has(route.countryCode)) continue;
    } else if (!matchesDestinationPreset(route, params.preset)) {
      continue;
    }
    const metro = getMetroInfo(dest, route.cityName, route.countryCode);
    const gkey = allowMetro ? metro.key : dest;
    let bucket = outDedup.get(gkey);
    if (!bucket) {
      bucket = new Map();
      outDedup.set(gkey, bucket);
    }
    for (const f of fares) {
      const k = `${f.origin}|${f.destination}|${f.departureTime}|${f.carrierCode}`;
      const prev = bucket.get(k);
      if (!prev || (f.price ?? Infinity) < (prev.price ?? Infinity)) {
        bucket.set(k, f);
      }
    }
  }

  for (const [dest, fares] of Object.entries(rawInByDest)) {
    if (excludeSet.has(dest) || originSet.has(dest)) continue;
    const route = matrix.routeMeta[dest];
    if (!route) continue;
    if (includeSet.size > 0) {
      if (!includeSet.has(dest) && !includeSet.has(route.countryCode)) continue;
    } else if (!matchesDestinationPreset(route, params.preset)) {
      continue;
    }
    const metro = getMetroInfo(dest, route.cityName, route.countryCode);
    const gkey = allowMetro ? metro.key : dest;
    let bucket = inDedup.get(gkey);
    if (!bucket) {
      bucket = new Map();
      inDedup.set(gkey, bucket);
    }
    for (const f of fares) {
      const k = `${f.origin}|${f.destination}|${f.departureTime}|${f.carrierCode}`;
      const prev = bucket.get(k);
      if (!prev || (f.price ?? Infinity) < (prev.price ?? Infinity)) {
        bucket.set(k, f);
      }
    }
  }

  for (const [gkey, map] of outDedup.entries()) {
    outboundByGroup[gkey] = Array.from(map.values());
  }
  for (const [gkey, map] of inDedup.entries()) {
    inboundByGroup[gkey] = Array.from(map.values());
  }

  const deduped = new Map<string, ScoredTrip>();
  const consider = (trip: ScoredTrip) => {
    if (params.maxPrice !== null && trip.totalPrice > params.maxPrice) return;
    if (params.maxLeaveDays !== null && trip.leaveDays > params.maxLeaveDays) return;
    const existing = deduped.get(trip.id);
    if (!existing || trip.totalPrice < existing.totalPrice) {
      deduped.set(trip.id, trip);
    }
  };

  // 1. Exhaustively pair unified outbound & inbound legs
  for (const [gkey, outList] of Object.entries(outboundByGroup)) {
    const inList = inboundByGroup[gkey];
    if (!inList || inList.length === 0) continue;

    for (const outF of outList) {
      if (outF.day < effStart || outF.day > effEnd) continue;
      if (outWeekSet && !outWeekSet.has(weekdayMon0(outF.day))) continue;
      if (params.avoidRedeye && timeMinutesFromDateTime(outF.departureTime) < 390) continue;
      const outGroup = getAirlineGroup(outF.carrierCode, outF.carrierName).key;
      const route = matrix.routeMeta[outF.destination];
      if (!route) continue;
      const coords = matrix.cityCoords?.[outF.destination] || null;

      for (const inF of inList) {
        if (inF.day < effStart || inF.day > effEnd) continue;
        if (inF.day < outF.day) continue;
        const nights = diffDaysIso(outF.day, inF.day);
        if (nights < minNights || nights > maxNights) continue;
        if (!allowMetro && outF.destination !== inF.origin) continue;
        if (!params.allowOpenJaw && outF.origin !== inF.destination) continue;
        const inGroup = getAirlineGroup(inF.carrierCode, inF.carrierName).key;
        if (!allowCross && outGroup !== inGroup) continue;
        if (inWeekSet && !inWeekSet.has(weekdayMon0(inF.day))) continue;
        if (params.avoidRedeye && timeMinutesFromDateTime(inF.departureTime) < 390) continue;
        if (diffHoursWallDateTime(outF.arrivalTime, inF.departureTime) <= 3) continue;
        if (params.maxPrice !== null && (outF.price ?? 0) + (inF.price ?? 0) > params.maxPrice) continue;

        const src: "ryanair" | "kiwi" =
          outGroup === "ryanair" && inGroup === "ryanair" ? "ryanair" : "kiwi";
        consider(
          scoreTrip(outF, inF, route, publicHolidays, {
            freeDepartureAfter: params.freeDepartureAfter,
            freeArrivalBefore: params.freeArrivalBefore,
            weights,
            source: src,
            coords,
          })
        );
      }
    }
  }

  // 2. Also merge pre-paired providerTrips (if present for backward compatibility)
  if (params.includeOtherAirlines) {
    for (const pt of matrix.providerTrips || []) {
      const dest = pt.route.destination;
      if (excludeSet.has(dest) || originSet.has(dest)) continue;
      if (includeSet.size > 0) {
        if (!includeSet.has(dest) && !includeSet.has(pt.route.countryCode)) continue;
      } else if (!matchesDestinationPreset(pt.route, params.preset)) {
        continue;
      }
      if (pt.outbound.day < effStart || pt.outbound.day > effEnd) continue;
      if (pt.inbound.day < effStart || pt.inbound.day > effEnd) continue;
      const nights = diffDaysIso(pt.outbound.day, pt.inbound.day);
      if (nights < minNights || nights > maxNights) continue;
      if (!allowMetro && pt.outbound.destination !== pt.inbound.origin) continue;
      if (!params.allowOpenJaw && pt.outbound.origin !== pt.inbound.destination) continue;
      const outG = getAirlineGroup(pt.outbound.carrierCode, pt.outbound.carrierName).key;
      const inG = getAirlineGroup(pt.inbound.carrierCode, pt.inbound.carrierName).key;
      if (!allowCross && outG !== inG) continue;
      if (outWeekSet && !outWeekSet.has(weekdayMon0(pt.outbound.day))) continue;
      if (inWeekSet && !inWeekSet.has(weekdayMon0(pt.inbound.day))) continue;
      if (
        params.avoidRedeye &&
        (timeMinutesFromDateTime(pt.outbound.departureTime) < 390 ||
          timeMinutesFromDateTime(pt.inbound.departureTime) < 390)
      ) {
        continue;
      }
      if (diffHoursWallDateTime(pt.outbound.arrivalTime, pt.inbound.departureTime) <= 3) continue;
      if (params.maxPrice !== null && pt.totalPrice > params.maxPrice) continue;

      consider(
        scoreTrip(pt.outbound, pt.inbound, pt.route, publicHolidays, {
          freeDepartureAfter: params.freeDepartureAfter,
          freeArrivalBefore: params.freeArrivalBefore,
          weights,
          totalPriceOverride: pt.totalPrice,
          source: "kiwi",
          providerBookingUrl: pt.providerBookingUrl,
          coords: matrix.cityCoords?.[dest] || null,
        })
      );
    }
  }

  // 3. Rate every trip against comparable metro prices (±30 days) + localStorage history
  const preFiltered = Array.from(deduped.values());
  const samplesByMetro: Record<string, Array<{ day: string; price: number }>> = {};
  for (const t of preFiltered) {
    (samplesByMetro[t.metroKey] ||= []).push({ day: t.outbound.day, price: t.totalPrice });
  }
  const history = includeHistory ? loadPriceHistory() : [];
  for (const t of preFiltered) {
    const liveComp = (samplesByMetro[t.metroKey] || [])
      .filter((s) => Math.abs(diffDaysIso(s.day, t.outbound.day)) <= 30)
      .map((s) => s.price);
    const histComp = includeHistory
      ? getHistoricalPrices(history, t.metroKey, t.outbound.day, t.currency)
      : [];
    t.priceRating = ratePrice(t.totalPrice, [...liveComp, ...histComp]);
  }

  // 4. Compute airline counts BEFORE selectedAirlines filter
  const airlineCounts: Record<string, { label: string; count: number; badgeClass: string }> = {};
  for (const trip of preFiltered) {
    const key = getTripAirlineFilterKey(trip);
    if (!airlineCounts[key]) {
      if (key === "mixed") {
        airlineCounts[key] = {
          label: "Mixed Airlines",
          count: 0,
          badgeClass: "bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-200 dark:border-violet-800",
        };
      } else {
        const g = getAirlineGroup(trip.outboundCarrierCode, trip.outboundCarrierName);
        airlineCounts[key] = { label: g.label, count: 0, badgeClass: g.badgeClass };
      }
    }
    airlineCounts[key].count += 1;
  }

  const airlineFiltered =
    selectedAirlines.size === 0
      ? preFiltered
      : preFiltered.filter((t) => selectedAirlines.has(getTripAirlineFilterKey(t)));

  const sortedAll = sortTrips(airlineFiltered, params.sortBy);
  const byGroup: Record<string, ScoredTrip[]> = {};
  const byDestination: Record<string, ScoredTrip[]> = {};
  for (const trip of sortedAll) {
    const gkey = allowMetro ? trip.metroKey : trip.outbound.destination;
    (byGroup[gkey] ||= []).push(trip);
    (byDestination[trip.outbound.destination] ||= []).push(trip);
  }

  const displayedTrips =
    params.viewMode === "best_per_dest"
      ? sortTrips(
          Object.values(byGroup).map((list) => list[0]),
          params.sortBy
        )
      : sortedAll;

  return {
    allTrips: sortedAll,
    displayedTrips,
    byGroup,
    byDestination,
    outboundLegsByGroup: outboundByGroup,
    inboundLegsByGroup: inboundByGroup,
    airlineCounts,
  };
}

export function getOneDayDepartures(
  matrix: FareMatrix,
  dayIso: string,
  params: SearchFilterParams,
  timeWindow: "all" | "evening" | "morning" = "all"
): OneDayDeparture[] {
  const originSet = new Set(params.origins.map((o) => o.toUpperCase()));
  const selectedAirlines = new Set(params.selectedAirlines.map((s) => s.toLowerCase()));
  const allOut: DailyFare[] = [];
  for (const list of Object.values(matrix.outboundByDest)) allOut.push(...list);
  if (params.includeOtherAirlines) {
    for (const f of matrix.outboundLegs || []) allOut.push(f);
  }

  const dedup = new Map<string, DailyFare>();
  const metroPrices: Record<string, number[]> = {};
  for (const f of allOut) {
    if (originSet.has(f.destination)) continue;
    const route = matrix.routeMeta[f.destination];
    if (!route || f.price === null) continue;
    const metro = getMetroInfo(f.destination, route.cityName, route.countryCode);
    if (Math.abs(diffDaysIso(f.day, dayIso)) <= 30) {
      (metroPrices[metro.key] ||= []).push(f.price);
    }
    if (f.day !== dayIso) continue;
    const depMin = timeMinutesFromDateTime(f.departureTime);
    if (timeWindow === "evening" && depMin < 1020) continue;
    if (timeWindow === "morning" && depMin >= 720) continue;
    if (!matchesDestinationPreset(route, params.preset)) continue;
    const airlineKey = getAirlineGroup(f.carrierCode, f.carrierName).key;
    if (selectedAirlines.size > 0 && !selectedAirlines.has(airlineKey)) continue;

    const k = `${f.origin}|${f.destination}|${f.departureTime}|${f.carrierCode}`;
    const prev = dedup.get(k);
    if (!prev || (f.price ?? Infinity) < (prev.price ?? Infinity)) {
      dedup.set(k, f);
    }
  }

  const items: OneDayDeparture[] = [];
  for (const fare of dedup.values()) {
    const route = matrix.routeMeta[fare.destination];
    if (!route || fare.price === null) continue;
    const metro = getMetroInfo(fare.destination, route.cityName, route.countryCode);
    items.push({
      fare,
      route,
      metroKey: metro.key,
      metroName: metro.name,
      bookingLink: oneWayBookingLink(fare, "Out"),
      priceRating: ratePrice(fare.price, metroPrices[metro.key] || []),
    });
  }

  items.sort(
    (a, b) =>
      (a.fare.price ?? Infinity) - (b.fare.price ?? Infinity) ||
      a.fare.departureTime.localeCompare(b.fare.departureTime)
  );
  return items;
}

export function serializeParamsToQuery(params: SearchFilterParams): string {
  const sp = new URLSearchParams();
  if (params.origins.length > 0) sp.set("o", params.origins.join(","));
  sp.set("from", params.startDate);
  sp.set("to", params.endDate);
  sp.set("nmin", String(params.minNights));
  sp.set("nmax", String(params.maxNights));
  if (!params.allowOpenJaw) sp.set("oj", "0");
  if (!params.allowCrossAirline) sp.set("ca", "0");
  if (!params.allowMetroPairing) sp.set("mpair", "0");
  if (!params.includeOtherAirlines) sp.set("oa", "0");
  if (params.selectedAirlines.length > 0) sp.set("al", params.selectedAirlines.join(","));
  if (params.holidayCountry) sp.set("hc", params.holidayCountry);
  if (params.currency !== "EUR") sp.set("cur", params.currency);
  if (params.preset !== "all") sp.set("p", params.preset);
  if (params.maxPrice !== null) sp.set("mp", String(params.maxPrice));
  if (params.maxLeaveDays !== null) sp.set("ml", String(params.maxLeaveDays));
  if (params.avoidRedeye) sp.set("nr", "1");
  if (params.outboundWeekdays.length > 0) sp.set("ow", params.outboundWeekdays.join(","));
  if (params.inboundWeekdays.length > 0) sp.set("iw", params.inboundWeekdays.join(","));
  if (params.freeDepartureAfter !== "17:00") sp.set("fd", params.freeDepartureAfter ?? "off");
  if (params.freeArrivalBefore !== "09:00") sp.set("fa", params.freeArrivalBefore ?? "off");
  if (params.weightsPreset !== "balanced") sp.set("w", params.weightsPreset);
  if (params.sortBy !== "overall") sp.set("s", params.sortBy);
  if (params.viewMode !== "best_per_dest") sp.set("v", params.viewMode);
  if (params.excludedDestinations.length > 0) sp.set("ex", params.excludedDestinations.join(","));
  if (params.includedDestinations.length > 0) sp.set("in", params.includedDestinations.join(","));
  return sp.toString();
}

export function parseParamsFromQuery(
  search: string,
  defaults: SearchFilterParams
): SearchFilterParams {
  const sp = new URLSearchParams(search);
  if ([...sp.keys()].length === 0) return defaults;

  const list = (key: string) =>
    (sp.get(key) || "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

  const lowerList = (key: string) =>
    (sp.get(key) || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

  const numList = (key: string) =>
    (sp.get(key) || "")
      .split(",")
      .filter((s) => s.trim() !== "")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);

  const fdRaw = sp.get("fd");
  const faRaw = sp.get("fa");

  return {
    ...defaults,
    origins: list("o").length > 0 ? list("o") : defaults.origins,
    startDate: sp.get("from") || defaults.startDate,
    endDate: sp.get("to") || defaults.endDate,
    minNights: sp.get("nmin") ? Number(sp.get("nmin")) : defaults.minNights,
    maxNights: sp.get("nmax") ? Number(sp.get("nmax")) : defaults.maxNights,
    allowOpenJaw: sp.get("oj") !== "0",
    allowCrossAirline: sp.get("ca") !== "0",
    allowMetroPairing: sp.get("mpair") !== "0",
    includeOtherAirlines: sp.get("oa") !== "0",
    selectedAirlines: sp.get("al") ? lowerList("al") : defaults.selectedAirlines,
    holidayCountry: (sp.get("hc") || defaults.holidayCountry).toUpperCase(),
    currency: (sp.get("cur") || defaults.currency).toUpperCase(),
    preset: (sp.get("p") as DestinationPreset) || defaults.preset,
    maxPrice: sp.get("mp") ? Number(sp.get("mp")) : defaults.maxPrice,
    maxLeaveDays: sp.get("ml") !== null ? Number(sp.get("ml")) : defaults.maxLeaveDays,
    avoidRedeye: sp.get("nr") === "1",
    outboundWeekdays: sp.get("ow") ? numList("ow") : defaults.outboundWeekdays,
    inboundWeekdays: sp.get("iw") ? numList("iw") : defaults.inboundWeekdays,
    freeDepartureAfter:
      fdRaw === null ? defaults.freeDepartureAfter : fdRaw === "off" ? null : fdRaw,
    freeArrivalBefore:
      faRaw === null ? defaults.freeArrivalBefore : faRaw === "off" ? null : faRaw,
    weightsPreset: (sp.get("w") as WeightsPreset) || defaults.weightsPreset,
    sortBy: (sp.get("s") as SortBy) || defaults.sortBy,
    viewMode: sp.get("v") === "all" ? "all" : "best_per_dest",
    excludedDestinations: list("ex"),
    includedDestinations: list("in"),
  };
}

export { formatWallDateTime };
