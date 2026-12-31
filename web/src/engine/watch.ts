import type { ScoredTrip, WatchedTrip } from "./types";

const WATCH_KEY = "fs_watched_v1";

export function loadWatchedTrips(): WatchedTrip[] {
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WatchedTrip[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveWatchedTrips(list: WatchedTrip[]): void {
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function watchedKeyForTrip(t: Pick<
  ScoredTrip,
  "outbound" | "inbound" | "outboundCarrierCode" | "inboundCarrierCode"
>): string {
  return [
    t.outbound.origin,
    t.outbound.destination,
    t.outbound.day,
    t.outboundCarrierCode,
    t.inbound.origin,
    t.inbound.destination,
    t.inbound.day,
    t.inboundCarrierCode,
  ].join("|");
}

export function watchedKeyForSaved(w: WatchedTrip): string {
  return [
    w.outOrigin,
    w.outDest,
    w.outDay,
    w.outCarrier,
    w.inOrigin,
    w.inDest,
    w.inDay,
    w.inCarrier,
  ].join("|");
}

export function tripToWatched(trip: ScoredTrip): WatchedTrip {
  return {
    id: watchedKeyForTrip(trip),
    savedAt: Date.now(),
    metroName: trip.metroName || trip.cityName,
    countryCode: trip.countryCode,
    outOrigin: trip.outbound.origin,
    outDest: trip.outbound.destination,
    outDay: trip.outbound.day,
    outDepTime: trip.outbound.departureTime,
    outArrTime: trip.outbound.arrivalTime,
    outCarrier: trip.outboundCarrierCode,
    outCarrierName: trip.outboundCarrierName,
    inOrigin: trip.inbound.origin,
    inDest: trip.inbound.destination,
    inDay: trip.inbound.day,
    inDepTime: trip.inbound.departureTime,
    inArrTime: trip.inbound.arrivalTime,
    inCarrier: trip.inboundCarrierCode,
    inCarrierName: trip.inboundCarrierName,
    savedPrice: trip.totalPrice,
    currency: trip.currency,
    leaveDays: trip.leaveDays,
    bookingLinks: trip.bookingLinks,
  };
}

export function isTripWatched(watched: WatchedTrip[], trip: ScoredTrip): boolean {
  const k = watchedKeyForTrip(trip);
  return watched.some((w) => w.id === k);
}

export function toggleWatchTrip(watched: WatchedTrip[], trip: ScoredTrip): WatchedTrip[] {
  const k = watchedKeyForTrip(trip);
  const exists = watched.some((w) => w.id === k);
  const next = exists ? watched.filter((w) => w.id !== k) : [tripToWatched(trip), ...watched];
  saveWatchedTrips(next);
  return next;
}

export function removeWatchedTrip(watched: WatchedTrip[], id: string): WatchedTrip[] {
  const next = watched.filter((w) => w.id !== id);
  saveWatchedTrips(next);
  return next;
}

export function matchWatchedWithLive(
  w: WatchedTrip,
  liveTrips: ScoredTrip[]
): { liveTrip: ScoredTrip | null; delta: number | null } {
  const k = watchedKeyForSaved(w);
  const hit = liveTrips.find((t) => watchedKeyForTrip(t) === k) || null;
  if (!hit) return { liveTrip: null, delta: null };
  return {
    liveTrip: hit,
    delta: Math.round((hit.totalPrice - w.savedPrice) * 100) / 100,
  };
}
