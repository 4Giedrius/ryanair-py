import type { DailyFare, ProviderRoundTrip, RouteInfo } from "./types";

const KIWI_GRAPHQL_URL =
  "https://api.skypicker.com/umbrella/v2/graphql?featureName=SearchReturnItinerariesQuery";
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
      if (k && k.startsWith("fs_kiwi_v1_")) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

interface KiwiStation {
  code?: string;
  name?: string;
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
    const outOrigin = outSrc.code.toUpperCase();
    const outDest = outDst.code.toUpperCase();
    const inOrigin = inSrc.code.toUpperCase();
    const inDest = inDst.code.toUpperCase();

    const outbound: DailyFare = {
      origin: outOrigin,
      destination: outDest,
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
      origin: inOrigin,
      destination: inDest,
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
      origin: outOrigin,
      destination: outDest,
      destinationName: outDst.name || outDest,
      cityName: outDst.city?.name || outDst.name || outDest,
      countryCode: (outDst.city?.country?.code || "").toUpperCase(),
      countryName: outDst.city?.country?.name || "",
      latitude: null,
      longitude: null,
      schengen: null,
    };

    const providerBookingUrl = item.bookingOptions?.edges?.[0]?.node?.bookingUrl;

    results.push({
      source: "kiwi",
      outbound,
      inbound,
      route,
      totalPrice: priceNum,
      currency: cur,
      providerBookingUrl,
    });
  }

  return results;
}

async function fetchKiwiCountry(
  origins: string[],
  countryCode: string,
  startDate: string,
  endDate: string,
  minNights: number,
  maxNights: number,
  currency: string,
  excludeCarriers: string[],
  signal?: AbortSignal,
  forceRefresh = false
): Promise<ProviderRoundTrip[]> {
  const normOrig = Array.from(new Set(origins.map((o) => o.toUpperCase()))).sort();
  const cc = countryCode.toUpperCase();
  const cur = currency.toUpperCase();
  const cacheKey = `fs_kiwi_v1_${cur}_${normOrig.join("-")}_${cc}_${startDate}_${endDate}_${minNights}_${maxNights}_${excludeCarriers.join("-")}`;

  if (!forceRefresh) {
    const cached = readCache<ProviderRoundTrip[]>(cacheKey);
    if (cached) return cached;
  }

  const body = JSON.stringify({
    query: KIWI_RETURN_QUERY,
    variables: {
      search: {
        itinerary: {
          source: { ids: normOrig.map((o) => `Station:airport:${o}`) },
          destination: { ids: [`Country:${cc}`] },
          outboundDepartureDate: {
            start: `${startDate}T00:00:00`,
            end: `${endDate}T23:59:59`,
          },
          inboundDepartureDate: {
            start: `${startDate}T00:00:00`,
            end: `${endDate}T23:59:59`,
          },
          nightsCount: {
            start: Math.max(0, minNights),
            end: Math.max(minNights, maxNights),
          },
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
      const res = await fetch(KIWI_GRAPHQL_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal,
      });
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) return [];
      const payload = (await res.json()) as KiwiGraphQLResponse;
      if (payload.errors?.length) return [];
      const parsed = parseKiwiResponse(payload, cur);
      writeCache(cacheKey, parsed);
      return parsed;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }
  throw lastErr;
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
  concurrency?: number;
  onProgress?: (done: number, total: number, currentCountry: string) => void;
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
    concurrency = 6,
    onProgress,
  } = options;

  const trips: ProviderRoundTrip[] = [];
  const failedCountries: string[] = [];
  let done = 0;
  let index = 0;
  const total = countries.length;

  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (index < total) {
      if (signal?.aborted) return;
      const cc = countries[index++];
      try {
        const rows = await fetchKiwiCountry(
          origins,
          cc,
          startDate,
          endDate,
          minNights,
          maxNights,
          currency,
          excludeCarriers,
          signal,
          forceRefresh
        );
        trips.push(...rows);
      } catch {
        if (!signal?.aborted) failedCountries.push(`kiwi:${cc}`);
      } finally {
        done += 1;
        onProgress?.(done, total, cc);
      }
    }
  });

  await Promise.all(runners);
  return { trips, failedCountries };
}
