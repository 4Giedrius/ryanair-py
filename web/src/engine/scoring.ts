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
import type {
  DailyFare,
  DayBreakdown,
  DestinationPreset,
  FareMatrix,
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
  "TIA", "TGD", "RIX", "TLL",
]);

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

  // Penalties for inconvenient departures/arrivals
  if (outDepMin < 360) score -= 18;
  else if (outDepMin < 405) score -= 8;

  if (outArrMin >= 1410 || outArrMin < 300) score -= 12;

  if (inDepMin < 390) score -= 18;
  else if (inDepMin < 450) score -= 8;

  if (inArrMin >= 30 && inArrMin < 270) score -= 12;

  // Bonuses for worker-friendly weekend flight times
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

export function scoreTrip(
  outbound: DailyFare,
  inbound: DailyFare,
  route: RouteInfo,
  publicHolidays: Record<string, string>,
  options: {
    freeDepartureAfter?: string | null;
    freeArrivalBefore?: string | null;
    weights?: [number, number, number];
  } = {}
): ScoredTrip {
  const nights = diffDaysIso(outbound.day, inbound.day);
  const totalPrice = round2(outbound.price + inbound.price);
  const isOpenJaw = outbound.origin !== inbound.destination;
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

  return {
    id: `${outbound.origin}-${outbound.destination}-${outbound.day}-${inbound.day}-${inbound.destination}`,
    outbound,
    inbound,
    destinationName: route.destinationName,
    cityName: route.cityName,
    countryCode: route.countryCode,
    countryName: route.countryName,
    isOpenJaw,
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
    bookingUrls: buildBookingUrls(outbound, inbound),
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
  publicHolidays: Record<string, string>
): { allTrips: ScoredTrip[]; displayedTrips: ScoredTrip[]; byDestination: Record<string, ScoredTrip[]> } {
  const includeSet = new Set(params.includedDestinations.map((c) => c.toUpperCase()));
  const excludeSet = new Set(params.excludedDestinations.map((c) => c.toUpperCase()));
  const outWeekSet = params.outboundWeekdays.length > 0 ? new Set(params.outboundWeekdays) : null;
  const inWeekSet = params.inboundWeekdays.length > 0 ? new Set(params.inboundWeekdays) : null;
  const weights = WEIGHT_PRESETS[params.weightsPreset] || WEIGHT_PRESETS.balanced;

  const effStart = params.activeWindow ? params.activeWindow.startDate : params.startDate;
  const effEnd = params.activeWindow ? params.activeWindow.endDate : params.endDate;
  const minNights = params.activeWindow ? Math.max(1, diffDaysIso(effStart, effEnd) - 1) : params.minNights;
  const maxNights = params.activeWindow ? diffDaysIso(effStart, effEnd) + 1 : params.maxNights;

  const allTrips: ScoredTrip[] = [];

  for (const [dest, outFares] of Object.entries(matrix.outboundByDest)) {
    if (excludeSet.has(dest)) continue;
    const route = matrix.routeMeta[dest];
    if (!route) continue;
    if (includeSet.size > 0) {
      if (!includeSet.has(dest) && !includeSet.has(route.countryCode)) continue;
    } else if (!matchesDestinationPreset(route, params.preset)) {
      continue;
    }

    const inFares = matrix.inboundByDest[dest];
    if (!inFares || inFares.length === 0) continue;

    for (const outF of outFares) {
      if (outF.day < effStart || outF.day > effEnd) continue;
      if (outWeekSet && !outWeekSet.has(weekdayMon0(outF.day))) continue;
      if (params.avoidRedeye && timeMinutesFromDateTime(outF.departureTime) < 390) continue;

      for (const inF of inFares) {
        if (inF.day < effStart || inF.day > effEnd) continue;
        if (inF.day < outF.day) continue;
        const nights = diffDaysIso(outF.day, inF.day);
        if (nights < minNights || nights > maxNights) continue;
        if (!params.allowOpenJaw && outF.origin !== inF.destination) continue;
        if (inWeekSet && !inWeekSet.has(weekdayMon0(inF.day))) continue;
        if (params.avoidRedeye && timeMinutesFromDateTime(inF.departureTime) < 390) continue;
        if (diffHoursWallDateTime(outF.arrivalTime, inF.departureTime) <= 3) continue;
        if (params.maxPrice !== null && outF.price + inF.price > params.maxPrice) continue;

        const trip = scoreTrip(outF, inF, route, publicHolidays, {
          freeDepartureAfter: params.freeDepartureAfter,
          freeArrivalBefore: params.freeArrivalBefore,
          weights,
        });
        if (params.maxLeaveDays !== null && trip.leaveDays > params.maxLeaveDays) continue;
        allTrips.push(trip);
      }
    }
  }

  const sortedAll = sortTrips(allTrips, params.sortBy);
  const byDestination: Record<string, ScoredTrip[]> = {};
  for (const trip of sortedAll) {
    (byDestination[trip.outbound.destination] ||= []).push(trip);
  }

  const displayedTrips =
    params.viewMode === "best_per_dest"
      ? sortTrips(
          Object.values(byDestination).map((list) => list[0]),
          params.sortBy
        )
      : sortedAll;

  return {
    allTrips: sortedAll,
    displayedTrips,
    byDestination,
  };
}

export function serializeParamsToQuery(params: SearchFilterParams): string {
  const sp = new URLSearchParams();
  if (params.origins.length > 0) sp.set("o", params.origins.join(","));
  sp.set("from", params.startDate);
  sp.set("to", params.endDate);
  sp.set("nmin", String(params.minNights));
  sp.set("nmax", String(params.maxNights));
  if (!params.allowOpenJaw) sp.set("oj", "0");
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

// Keep unused export clean if ever needed
export { formatWallDateTime };
