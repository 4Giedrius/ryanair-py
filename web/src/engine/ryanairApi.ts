import { iterMonthsInRange } from "./datetime";
import type { AirportOption, DailyFare, FareMatrix, RouteInfo } from "./types";

const AIRPORTS_TTL_MS = 24 * 60 * 60 * 1000;
const ROUTES_TTL_MS = 12 * 60 * 60 * 1000;
const FARES_TTL_MS = 30 * 60 * 1000;

function readCache<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: T };
    if (Date.now() - parsed.savedAt > ttlMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ignore quota issues
  }
}

export function clearFareCache(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("fs_fares_v1_")) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

async function fetchJsonWithRetry<T>(
  url: string,
  signal?: AbortSignal,
  maxAttempts = 3
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, { signal });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      if (attempt < maxAttempts) {
        const delay = 250 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

export async function fetchActiveAirports(
  signal?: AbortSignal
): Promise<AirportOption[]> {
  const cacheKey = "fs_airports_v1";
  const cached = readCache<AirportOption[]>(cacheKey, AIRPORTS_TTL_MS);
  if (cached && cached.length > 0) return cached;

  const raw = await fetchJsonWithRetry<
    Array<{
      iataCode?: string;
      name?: string;
      city?: { name?: string };
      country?: { code?: string; name?: string };
    }>
  >("https://www.ryanair.com/api/views/locate/3/airports/en/active", signal);

  const list: AirportOption[] = raw
    .filter((a) => Boolean(a.iataCode && a.name))
    .map((a) => ({
      code: (a.iataCode || "").toUpperCase(),
      name: a.name || "",
      cityName: a.city?.name || a.name || "",
      countryCode: (a.country?.code || "").toUpperCase(),
      countryName: a.country?.name || "",
    }))
    .sort((a, b) => a.cityName.localeCompare(b.cityName) || a.code.localeCompare(b.code));

  writeCache(cacheKey, list);
  return list;
}

export async function fetchRoutesFromOrigin(
  origin: string,
  signal?: AbortSignal,
  forceRefresh = false
): Promise<RouteInfo[]> {
  const orig = origin.toUpperCase();
  const cacheKey = `fs_routes_v1_${orig}`;
  if (!forceRefresh) {
    const cached = readCache<RouteInfo[]>(cacheKey, ROUTES_TTL_MS);
    if (cached && cached.length > 0) return cached;
  }

  const raw = await fetchJsonWithRetry<
    Array<{
      arrivalAirport?: {
        code?: string;
        name?: string;
        city?: { name?: string };
        country?: { code?: string; name?: string; schengen?: boolean };
        coordinates?: { latitude?: number; longitude?: number };
      };
    }>
  >(
    `https://www.ryanair.com/api/views/locate/searchWidget/routes/en/airport/${orig}`,
    signal
  );

  const routes: RouteInfo[] = [];
  for (const item of raw) {
    const arr = item.arrivalAirport;
    if (!arr?.code) continue;
    routes.push({
      origin: orig,
      destination: arr.code.toUpperCase(),
      destinationName: arr.name || arr.code.toUpperCase(),
      cityName: arr.city?.name || arr.name || arr.code.toUpperCase(),
      countryCode: (arr.country?.code || "").toUpperCase(),
      countryName: arr.country?.name || "",
      latitude: arr.coordinates?.latitude ?? null,
      longitude: arr.coordinates?.longitude ?? null,
      schengen: arr.country?.schengen ?? null,
    });
  }

  writeCache(cacheKey, routes);
  return routes;
}

interface RawCheapestPerDayFare {
  day?: string;
  departureDate?: string | null;
  arrivalDate?: string | null;
  soldOut?: boolean;
  unavailable?: boolean;
  price?: { value?: number; currencyCode?: string } | null;
}

interface RawCheapestPerDayResponse {
  outbound?: { fares?: RawCheapestPerDayFare[] };
  inbound?: { fares?: RawCheapestPerDayFare[] };
}

function parseDailyFares(
  rawFares: RawCheapestPerDayFare[] | undefined,
  origin: string,
  destination: string,
  fallbackCurrency: string
): DailyFare[] {
  if (!rawFares) return [];
  const out: DailyFare[] = [];
  for (const f of rawFares) {
    if (!f || f.unavailable || f.soldOut) continue;
    if (
      !f.day ||
      !f.departureDate ||
      !f.arrivalDate ||
      f.price == null ||
      typeof f.price.value !== "number"
    ) {
      continue;
    }
    out.push({
      origin,
      destination,
      day: f.day,
      departureTime: f.departureDate,
      arrivalTime: f.arrivalDate,
      price: f.price.value,
      currency: f.price.currencyCode || fallbackCurrency,
      carrierCode: "FR",
      carrierName: "Ryanair",
    });
  }
  return out;
}

export async function fetchMonthFares(
  origin: string,
  destination: string,
  monthStart: string,
  currency: string,
  signal?: AbortSignal,
  forceRefresh = false
): Promise<{ outbound: DailyFare[]; inbound: DailyFare[] }> {
  const orig = origin.toUpperCase();
  const dest = destination.toUpperCase();
  const cur = currency.toUpperCase();
  const cacheKey = `fs_fares_v1_${cur}_${orig}_${dest}_${monthStart}`;

  if (!forceRefresh) {
    const cached = readCache<{ outbound: DailyFare[]; inbound: DailyFare[] }>(
      cacheKey,
      FARES_TTL_MS
    );
    if (cached) return cached;
  }

  const params = new URLSearchParams({
    outboundMonthOfDate: monthStart,
    inboundMonthOfDate: monthStart,
    currency: cur,
  });
  const url = `https://www.ryanair.com/api/farfnd/v4/roundTripFares/${orig}/${dest}/cheapestPerDay?${params.toString()}`;
  const data = await fetchJsonWithRetry<RawCheapestPerDayResponse>(url, signal);

  const parsed = {
    outbound: parseDailyFares(data.outbound?.fares, orig, dest, cur),
    inbound: parseDailyFares(data.inbound?.fares, dest, orig, cur),
  };
  writeCache(cacheKey, parsed);
  return parsed;
}

export interface FetchMatrixProgress {
  done: number;
  total: number;
  currentRoute: string;
  phase: "routes" | "fares" | "done";
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      if (signal?.aborted) return;
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export async function fetchFareMatrix(options: {
  origins: string[];
  startDate: string;
  endDate: string;
  currency: string;
  signal?: AbortSignal;
  forceRefresh?: boolean;
  concurrency?: number;
  onProgress?: (p: FetchMatrixProgress) => void;
}): Promise<FareMatrix> {
  const {
    origins,
    startDate,
    endDate,
    currency,
    signal,
    forceRefresh = false,
    concurrency = 8,
    onProgress,
  } = options;

  const normOrigins = Array.from(
    new Set(origins.map((o) => o.trim().toUpperCase()).filter(Boolean))
  );
  const routesByOrigin: Record<string, RouteInfo[]> = {};
  const routeMeta: Record<string, RouteInfo> = {};
  const failedRoutes: string[] = [];

  onProgress?.({ done: 0, total: normOrigins.length, currentRoute: "Loading routes…", phase: "routes" });

  await Promise.all(
    normOrigins.map(async (orig) => {
      try {
        const routes = await fetchRoutesFromOrigin(orig, signal, forceRefresh);
        const cleaned = routes.filter((r) => !normOrigins.includes(r.destination));
        routesByOrigin[orig] = cleaned;
        for (const r of cleaned) {
          if (!routeMeta[r.destination]) {
            routeMeta[r.destination] = r;
          }
        }
      } catch {
        routesByOrigin[orig] = [];
        failedRoutes.push(`${orig} routes`);
      }
    })
  );

  const months = iterMonthsInRange(startDate, endDate);
  const tasks: Array<{ origin: string; destination: string; month: string }> = [];
  for (const orig of normOrigins) {
    for (const route of routesByOrigin[orig] || []) {
      for (const month of months) {
        tasks.push({ origin: orig, destination: route.destination, month });
      }
    }
  }

  const outboundByDest: Record<string, DailyFare[]> = {};
  const inboundByDest: Record<string, DailyFare[]> = {};
  let done = 0;
  const total = tasks.length;

  onProgress?.({ done: 0, total, currentRoute: "", phase: "fares" });

  await runPool(
    tasks,
    concurrency,
    async (task) => {
      if (signal?.aborted) return;
      const routeLabel = `${task.origin}→${task.destination} (${task.month.slice(0, 7)})`;
      try {
        const { outbound, inbound } = await fetchMonthFares(
          task.origin,
          task.destination,
          task.month,
          currency,
          signal,
          forceRefresh
        );
        if (outbound.length > 0) {
          (outboundByDest[task.destination] ||= []).push(...outbound);
        }
        if (inbound.length > 0) {
          (inboundByDest[task.destination] ||= []).push(...inbound);
        }
      } catch {
        if (!signal?.aborted) {
          failedRoutes.push(routeLabel);
        }
      } finally {
        done += 1;
        onProgress?.({ done, total, currentRoute: routeLabel, phase: "fares" });
      }
    },
    signal
  );

  onProgress?.({ done: total, total, currentRoute: "", phase: "done" });

  return {
    routesByOrigin,
    routeMeta,
    outboundByDest,
    inboundByDest,
    providerTrips: [],
    fetchedAt: Date.now(),
    failedRoutes,
  };
}
