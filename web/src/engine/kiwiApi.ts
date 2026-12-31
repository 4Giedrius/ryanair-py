import type { DailyFare, ProviderRoundTrip, RouteInfo } from "./types";

const KIWI_GRAPHQL_URL =
  "https://api.skypicker.com/umbrella/v2/graphql?featureName=SearchReturnItinerariesQuery";
const KIWI_ONEWAY_URL =
  "https://api.skypicker.com/umbrella/v2/graphql?featureName=SearchOneWayItinerariesQuery";
const KIWI_TTL_MS = 30 * 60 * 1000;

export const EUROPEAN_COUNTRIES = [
  "ES", "IT", "GB", "DE", "FR", "NL", "NO", "SE", "DK", "PL",
  "GR", "PT", "CY", "AT", "CH", "BE", "IE", "LV", "EE", "FI",
  "HR", "BG", "CZ", "HU", "RO", "MT", "TR", "GE", "AL", "ME",
];

export const WARM_SEARCH_COUNTRIES = [
  "ES", "PT", "IT", "GR", "CY", "MT", "HR", "ME", "AL", "BG",
  "MA", "TR", "JO", "IL", "FR",
];

const KIWI_ONEWAY_QUERY = `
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
`;

const KIWI_RETURN_QUERY = `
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
`;

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: T };
    if (Date.now() - parsed.savedAt > KIWI_TTL_MS) return null;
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

export function clearKiwiCache(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("fs_kiwi_v1_") || k.startsWith("fs_kiwi_ow_v1_"))) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

interface KiwiStation {
  code?: string;
  name?: string;
  gps?: { lat?: number; lng?: number };
  city?: {
    name?: string;
    country?: { code?: string; name?: string };
  };
}

interface KiwiSegment {
  code?: string;
  carrier?: { code?: string; name?: string };
  source?: { station?: KiwiStation; localTime?: string };
  destination?: { station?: KiwiStation; localTime?: string };
}

interface KiwiOneWayItinerary {
  price?: { amount?: string | number };
  sector?: { sectorSegments?: Array<{ segment?: KiwiSegment }> };
}

interface KiwiOneWayResponse {
  errors?: Array<{ message?: string }>;
  data?: {
    onewayItineraries?: {
      __typename?: string;
      itineraries?: KiwiOneWayItinerary[];
    };
  };
}

interface KiwiItinerary {
  price?: { amount?: string | number };
  bookingOptions?: { edges?: Array<{ node?: { bookingUrl?: string } }> };
  outbound?: { sectorSegments?: Array<{ segment?: KiwiSegment }> };
  inbound?: { sectorSegments?: Array<{ segment?: KiwiSegment }> };
}

interface KiwiGraphQLResponse {
  errors?: Array<{ message?: string }>;
  data?: {
    returnItineraries?: {
      __typename?: string;
      itineraries?: KiwiItinerary[];
    };
  };
}

export interface KiwiLegResult {
  fare: DailyFare;
  route: RouteInfo;
}

export function parseKiwiOneWayResponse(
  payload: KiwiOneWayResponse,
  currency: string,
  direction: "outbound" | "inbound" = "outbound"
): KiwiLegResult[] {
  const ow = payload.data?.onewayItineraries;
  if (!ow || ow.__typename !== "Itineraries") return [];

  const cur = currency.toUpperCase();
  const results: KiwiLegResult[] = [];

  for (const item of ow.itineraries || []) {
    const segs = item.sector?.sectorSegments || [];
    if (segs.length !== 1) continue;
    const seg = segs[0].segment;
    if (!seg) continue;

    const priceNum = Number(item.price?.amount);
    if (!Number.isFinite(priceNum) || priceNum <= 0) continue;

    const src = seg.source?.station;
    const dst = seg.destination?.station;
    const dep = seg.source?.localTime?.slice(0, 19);
    const arr = seg.destination?.localTime?.slice(0, 19);
    if (!src?.code || !dst?.code || !dep || !arr) continue;

    const carrierCode = (seg.carrier?.code || "").toUpperCase();
    const fare: DailyFare = {
      origin: src.code.toUpperCase(),
      destination: dst.code.toUpperCase(),
      day: dep.slice(0, 10),
      departureTime: dep,
      arrivalTime: arr,
      price: priceNum,
      currency: cur,
      carrierCode,
      carrierName: seg.carrier?.name || carrierCode,
      flightNumber: seg.code ? `${carrierCode} ${seg.code}` : undefined,
    };

    const citySt = direction === "outbound" ? dst : src;
    const route: RouteInfo = {
      origin: direction === "outbound" ? fare.origin : fare.destination,
      destination: citySt.code!.toUpperCase(),
      destinationName: citySt.name || citySt.code!.toUpperCase(),
      cityName: citySt.city?.name || citySt.name || citySt.code!.toUpperCase(),
      countryCode: (citySt.city?.country?.code || "").toUpperCase(),
      countryName: citySt.city?.country?.name || "",
      latitude: citySt.gps?.lat ?? null,
      longitude: citySt.gps?.lng ?? null,
      schengen: null,
    };

    results.push({ fare, route });
  }

  return results;
}

export function parseKiwiResponse(
  payload: KiwiGraphQLResponse,
  currency: string
): ProviderRoundTrip[] {
  const ri = payload.data?.returnItineraries;
  if (!ri || ri.__typename !== "Itineraries") return [];

  const cur = currency.toUpperCase();
  const results: ProviderRoundTrip[] = [];

  for (const item of ri.itineraries || []) {
    const outSegs = item.outbound?.sectorSegments || [];
    const inSegs = item.inbound?.sectorSegments || [];
    if (outSegs.length !== 1 || inSegs.length !== 1) continue;

    const outSeg = outSegs[0].segment;
    const inSeg = inSegs[0].segment;
    if (!outSeg || !inSeg) continue;

    const priceNum = Number(item.price?.amount);
    if (!Number.isFinite(priceNum) || priceNum <= 0) continue;

    const outSrc = outSeg.source?.station;
    const outDst = outSeg.destination?.station;
    const inSrc = inSeg.source?.station;
    const inDst = inSeg.destination?.station;
    const outDep = outSeg.source?.localTime?.slice(0, 19);
    const outArr = outSeg.destination?.localTime?.slice(0, 19);
    const inDep = inSeg.source?.localTime?.slice(0, 19);
    const inArr = inSeg.destination?.localTime?.slice(0, 19);

    if (
      !outSrc?.code || !outDst?.code || !inSrc?.code || !inDst?.code ||
      !outDep || !outArr || !inDep || !inArr
    ) {
      continue;
    }

    const outCarrier = (outSeg.carrier?.code || "").toUpperCase();
    const inCarrier = (inSeg.carrier?.code || "").toUpperCase();

    const outbound: DailyFare = {
      origin: outSrc.code.toUpperCase(),
      destination: outDst.code.toUpperCase(),
      day: outDep.slice(0, 10),
      departureTime: outDep,
      arrivalTime: outArr,
      price: null,
      currency: cur,
      carrierCode: outCarrier,
      carrierName: outSeg.carrier?.name || outCarrier,
      flightNumber: outSeg.code ? `${outCarrier} ${outSeg.code}` : undefined,
    };

    const inbound: DailyFare = {
      origin: inSrc.code.toUpperCase(),
      destination: inDst.code.toUpperCase(),
      day: inDep.slice(0, 10),
      departureTime: inDep,
      arrivalTime: inArr,
      price: null,
      currency: cur,
      carrierCode: inCarrier,
      carrierName: inSeg.carrier?.name || inCarrier,
      flightNumber: inSeg.code ? `${inCarrier} ${inSeg.code}` : undefined,
    };

    const route: RouteInfo = {
      origin: outbound.origin,
      destination: outbound.destination,
      destinationName: outDst.name || outbound.destination,
      cityName: outDst.city?.name || outDst.name || outbound.destination,
      countryCode: (outDst.city?.country?.code || "").toUpperCase(),
      countryName: outDst.city?.country?.name || "",
      latitude: null,
      longitude: null,
      schengen: null,
    };

    results.push({
      source: "kiwi",
      outbound,
      inbound,
      route,
      totalPrice: priceNum,
      currency: cur,
      providerBookingUrl: item.bookingOptions?.edges?.[0]?.node?.bookingUrl,
    });
  }

  return results;
}

async function fetchKiwiCountryOneWay(
  origins: string[],
  countryCode: string,
  startDate: string,
  endDate: string,
  direction: "outbound" | "inbound",
  currency: string,
  excludeCarriers: string[],
  signal?: AbortSignal,
  forceRefresh = false
): Promise<KiwiLegResult[]> {
  const normOrig = Array.from(new Set(origins.map((o) => o.toUpperCase()))).sort();
  const cc = countryCode.toUpperCase();
  const cur = currency.toUpperCase();
  const cacheKey = `fs_kiwi_ow_v1_${direction}_${cur}_${normOrig.join("-")}_${cc}_${startDate}_${endDate}_${excludeCarriers.join("-")}`;

  if (!forceRefresh) {
    const cached = readCache<KiwiLegResult[]>(cacheKey);
    if (cached) return cached;
  }

  const homeIds = normOrig.map((o) => `Station:airport:${o}`);
  const countryIds = [`Country:${cc}`];
  const srcIds = direction === "outbound" ? homeIds : countryIds;
  const dstIds = direction === "outbound" ? countryIds : homeIds;

  const body = JSON.stringify({
    query: KIWI_ONEWAY_QUERY,
    variables: {
      search: {
        itinerary: {
          source: { ids: srcIds },
          destination: { ids: dstIds },
          outboundDepartureDate: {
            start: `${startDate}T00:00:00`,
            end: `${endDate}T23:59:59`,
          },
        },
        passengers: { adults: 1 },
        cabinClass: { cabinClass: "ECONOMY", applyMixedClasses: false },
      },
      filter: {
        maxStopsCount: 0,
        excludeCarriers,
        limit: 50,
      },
      options: {
        currency: cur.toLowerCase(),
        locale: "en",
        partner: "skypicker",
        sortBy: "PRICE",
        sortOrder: "ASCENDING",
      },
    },
  });

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(KIWI_ONEWAY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal,
      });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) return [];
      const payload = (await res.json()) as KiwiOneWayResponse;
      if (payload.errors?.length) return [];
      const parsed = parseKiwiOneWayResponse(payload, cur, direction);
      writeCache(cacheKey, parsed);
      return parsed;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  throw lastErr;
}

export async function fetchKiwiOneWayLegs(options: {
  origins: string[];
  countries?: string[];
  startDate: string;
  endDate: string;
  currency: string;
  excludeCarriers?: string[];
  signal?: AbortSignal;
  forceRefresh?: boolean;
  concurrency?: number;
  onProgress?: (done: number, total: number, currentLabel: string) => void;
}): Promise<{
  outbound: KiwiLegResult[];
  inbound: KiwiLegResult[];
  failedCountries: string[];
}> {
  const {
    origins,
    countries = EUROPEAN_COUNTRIES,
    startDate,
    endDate,
    currency,
    excludeCarriers = ["FR"],
    signal,
    forceRefresh = false,
    concurrency = 8,
    onProgress,
  } = options;

  const jobs: Array<{ cc: string; direction: "outbound" | "inbound" }> = [];
  for (const cc of countries) {
    jobs.push({ cc, direction: "outbound" });
    jobs.push({ cc, direction: "inbound" });
  }

  const outbound: KiwiLegResult[] = [];
  const inbound: KiwiLegResult[] = [];
  const failedCountries: string[] = [];
  let done = 0;
  let index = 0;
  const total = jobs.length;

  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (index < total) {
      if (signal?.aborted) return;
      const job = jobs[index++];
      try {
        const rows = await fetchKiwiCountryOneWay(
          origins,
          job.cc,
          startDate,
          endDate,
          job.direction,
          currency,
          excludeCarriers,
          signal,
          forceRefresh
        );
        if (job.direction === "outbound") outbound.push(...rows);
        else inbound.push(...rows);
      } catch {
        if (!signal?.aborted) failedCountries.push(`kiwi:${job.cc}:${job.direction}`);
      } finally {
        done += 1;
        onProgress?.(done, total, job.cc);
      }
    }
  });

  await Promise.all(runners);
  return { outbound, inbound, failedCountries };
}

export async function fetchKiwiMultiAirlineTrips(options: {
  origins: string[];
  countries?: string[];
  startDate: string;
  endDate: string;
  minNights: number;
  maxNights: number;
  currency: string;
  excludeCarriers?: string[];
  signal?: AbortSignal;
  forceRefresh?: boolean;
}): Promise<{ trips: ProviderRoundTrip[]; failedCountries: string[] }> {
  const {
    origins,
    countries = EUROPEAN_COUNTRIES,
    startDate,
    endDate,
    minNights,
    maxNights,
    currency,
    excludeCarriers = ["FR"],
    signal,
    forceRefresh = false,
  } = options;

  const normOrig = Array.from(new Set(origins.map((o) => o.toUpperCase()))).sort();
  const cur = currency.toUpperCase();
  const trips: ProviderRoundTrip[] = [];
  const failedCountries: string[] = [];

  await Promise.all(
    countries.map(async (cc) => {
      const cacheKey = `fs_kiwi_v1_${cur}_${normOrig.join("-")}_${cc}_${startDate}_${endDate}_${minNights}_${maxNights}_${excludeCarriers.join("-")}`;
      if (!forceRefresh) {
        const cached = readCache<ProviderRoundTrip[]>(cacheKey);
        if (cached) {
          trips.push(...cached);
          return;
        }
      }
      try {
        const res = await fetch(KIWI_GRAPHQL_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: KIWI_RETURN_QUERY,
            variables: {
              search: {
                itinerary: {
                  source: { ids: normOrig.map((o) => `Station:airport:${o}`) },
                  destination: { ids: [`Country:${cc}`] },
                  outboundDepartureDate: { start: `${startDate}T00:00:00`, end: `${endDate}T23:59:59` },
                  inboundDepartureDate: { start: `${startDate}T00:00:00`, end: `${endDate}T23:59:59` },
                  nightsCount: { start: Math.max(0, minNights), end: Math.max(minNights, maxNights) },
                },
                passengers: { adults: 1 },
                cabinClass: { cabinClass: "ECONOMY", applyMixedClasses: false },
              },
              filter: {
                maxStopsCount: 0,
                allowReturnFromDifferentCity: false,
                allowChangeInboundDestination: true,
                allowChangeInboundSource: false,
                excludeCarriers,
                limit: 50,
              },
              options: { currency: cur.toLowerCase(), locale: "en", partner: "skypicker", sortBy: "PRICE", sortOrder: "ASCENDING" },
            },
          }),
          signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as KiwiGraphQLResponse;
        const parsed = parseKiwiResponse(payload, cur);
        writeCache(cacheKey, parsed);
        trips.push(...parsed);
      } catch {
        if (!signal?.aborted) failedCountries.push(`kiwi:${cc}`);
      }
    })
  );

  return { trips, failedCountries };
}
