import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  List,
  Map as MapIcon,
  Moon,
  Plane,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  SlidersHorizontal,
  Star,
  Sun,
} from "lucide-react";
import { DayDeparturesView } from "./components/DayDeparturesView";
import { HolidayBanner } from "./components/HolidayBanner";
import { OriginPicker } from "./components/OriginPicker";
import { TripCard } from "./components/TripCard";
import { WatchedView } from "./components/WatchedView";
import { addDaysIso, getTodayLocalIso } from "./engine/datetime";
import {
  fetchPublicHolidays,
  findHolidayOpportunities,
  HOLIDAY_COUNTRIES,
} from "./engine/holidays";
import {
  clearKiwiCache,
  EUROPEAN_COUNTRIES,
  fetchKiwiOneWayLegs,
  WARM_SEARCH_COUNTRIES,
} from "./engine/kiwiApi";
import { recordRoutePrices } from "./engine/pricing";
import {
  clearFareCache,
  fetchActiveAirports,
  fetchFareMatrix,
} from "./engine/ryanairApi";
import {
  buildTripsFromMatrix,
  countryCodeToFlag,
  currencySymbol,
  parseParamsFromQuery,
  serializeParamsToQuery,
} from "./engine/scoring";
import {
  isTripWatched,
  loadWatchedTrips,
  removeWatchedTrip,
  toggleWatchTrip,
} from "./engine/watch";
import type {
  AirportOption,
  AppTab,
  DestinationPreset,
  FareMatrix,
  SearchFilterParams,
  SortBy,
  TripDisplayView,
  WatchedTrip,
  WeightsPreset,
} from "./engine/types";

const LazyRouteMap = lazy(() =>
  import("./components/RouteMap").then((m) => ({ default: m.RouteMap }))
);

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

function buildDefaultParams(): SearchFilterParams {
  const today = getTodayLocalIso();
  return {
    origins: ["VNO", "KUN"],
    startDate: addDaysIso(today, 7),
    endDate: addDaysIso(today, 75),
    minNights: 2,
    maxNights: 5,
    allowOpenJaw: true,
    allowCrossAirline: true,
    allowMetroPairing: true,
    includeOtherAirlines: true,
    selectedAirlines: [],
    holidayCountry: "LT",
    currency: "EUR",
    preset: "all",
    includedDestinations: [],
    excludedDestinations: [],
    maxPrice: 220,
    maxLeaveDays: null,
    avoidRedeye: false,
    outboundWeekdays: [],
    inboundWeekdays: [],
    freeDepartureAfter: "17:00",
    freeArrivalBefore: "09:00",
    weightsPreset: "balanced",
    sortBy: "overall",
    viewMode: "best_per_dest",
    activeWindow: null,
  };
}

export default function App() {
  const [params, setParams] = useState<SearchFilterParams>(() =>
    parseParamsFromQuery(window.location.search, buildDefaultParams())
  );
  const [tab, setTab] = useState<AppTab>("trips");
  const [displayView, setDisplayView] = useState<TripDisplayView>("list");
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem("fs_theme_v1") === "dark";
    } catch {
      return false;
    }
  });
  const [watched, setWatched] = useState<WatchedTrip[]>(() => loadWatchedTrips());
  const [airports, setAirports] = useState<AirportOption[]>([]);
  const [matrix, setMatrix] = useState<FareMatrix | null>(null);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showWorkRules, setShowWorkRules] = useState(false);
  const [destSearch, setDestSearch] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const initialRunDone = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      localStorage.setItem("fs_theme_v1", darkMode ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    const q = serializeParamsToQuery(params);
    const next = q ? `${window.location.pathname}?${q}` : window.location.pathname;
    window.history.replaceState(null, "", next);
  }, [params]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchActiveAirports(ctrl.signal)
      .then(setAirports)
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    let active = true;
    fetchPublicHolidays(params.holidayCountry, params.startDate, params.endDate).then(
      (map) => {
        if (active) setHolidays(map);
      }
    );
    return () => {
      active = false;
    };
  }, [params.holidayCountry, params.startDate, params.endDate]);

  const runSearch = useCallback(
    async (forceRefresh = false, overrideParams?: SearchFilterParams) => {
      const p = overrideParams || params;
      if (p.origins.length === 0 || !p.startDate || !p.endDate || p.startDate > p.endDate) {
        setError("Please select at least one origin airport and a valid date range.");
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (forceRefresh) {
        clearFareCache();
        clearKiwiCache();
      }
      setLoading(true);
      setError(null);
      setProgressPct(5);
      setProgressText(
        p.includeOtherAirlines
          ? "Scanning Ryanair + Wizz Air, airBaltic, Norwegian, easyJet one-way legs…"
          : "Loading live Ryanair routes…"
      );

      let frDone = 0;
      let frTotal = 1;
      let kwDone = 0;
      let kwTotal = p.includeOtherAirlines ? 1 : 0;

      const updateProgress = (label: string) => {
        const total = frTotal + kwTotal;
        const pct = total > 0 ? Math.min(99, Math.round(((frDone + kwDone) / total) * 100)) : 50;
        setProgressPct(pct);
        setProgressText(label);
      };

      const kiwiCountries =
        p.preset === "warm" ? WARM_SEARCH_COUNTRIES : EUROPEAN_COUNTRIES;

      try {
        const [ryanairRes, kiwiRes] = await Promise.all([
          fetchFareMatrix({
            origins: p.origins,
            startDate: p.startDate,
            endDate: p.endDate,
            currency: p.currency,
            signal: ctrl.signal,
            forceRefresh,
            onProgress: (pr) => {
              frDone = pr.done;
              frTotal = Math.max(1, pr.total);
              updateProgress(
                pr.phase === "routes"
                  ? "Loading Ryanair routes…"
                  : `Ryanair ${pr.done}/${pr.total}${p.includeOtherAirlines ? ` · Multi-airline legs ${kwDone}/${kwTotal}` : ""}`
              );
            },
          }),
          p.includeOtherAirlines
            ? fetchKiwiOneWayLegs({
                origins: p.origins,
                countries: kiwiCountries,
                startDate: p.startDate,
                endDate: p.endDate,
                currency: p.currency,
                excludeCarriers: ["FR"],
                signal: ctrl.signal,
                forceRefresh,
                onProgress: (done, total, cc) => {
                  kwDone = done;
                  kwTotal = Math.max(1, total);
                  updateProgress(
                    `Ryanair ${frDone}/${frTotal} · Wizz/airBaltic/etc. ${done}/${total} (${cc})`
                  );
                },
              })
            : Promise.resolve({ outbound: [], inbound: [], failedCountries: [] }),
        ]);

        if (!ctrl.signal.aborted) {
          const mergedRouteMeta = { ...ryanairRes.routeMeta };
          const cityCoords: Record<string, { lat: number; lng: number }> = {};

          for (const r of Object.values(ryanairRes.routeMeta)) {
            if (r.latitude !== null && r.longitude !== null) {
              cityCoords[r.destination] = { lat: r.latitude, lng: r.longitude };
            }
          }
          for (const item of [...kiwiRes.outbound, ...kiwiRes.inbound]) {
            const d = item.route.destination;
            if (!mergedRouteMeta[d]) {
              mergedRouteMeta[d] = item.route;
            }
            if (item.route.latitude !== null && item.route.longitude !== null) {
              cityCoords[d] = { lat: item.route.latitude, lng: item.route.longitude };
            }
          }

          const merged: FareMatrix = {
            ...ryanairRes,
            routeMeta: mergedRouteMeta,
            outboundLegs: kiwiRes.outbound.map((x) => x.fare),
            inboundLegs: kiwiRes.inbound.map((x) => x.fare),
            cityCoords,
            providerTrips: [],
            failedRoutes: [...ryanairRes.failedRoutes, ...kiwiRes.failedCountries],
          };
          setMatrix(merged);
          setProgressPct(100);
          if (Object.keys(mergedRouteMeta).length === 0) {
            setError("No direct flights found for the selected origin(s) and date range.");
          }
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setError(
            err instanceof Error
              ? `Failed to fetch live prices: ${err.message}`
              : "Failed to fetch live prices."
          );
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [params]
  );

  useEffect(() => {
    if (!initialRunDone.current) {
      initialRunDone.current = true;
      void runSearch(false);
    }
  }, [runSearch]);

  const opportunities = useMemo(
    () => findHolidayOpportunities(params.startDate, params.endDate, holidays),
    [params.startDate, params.endDate, holidays]
  );

  const computed = useMemo(() => {
    if (!matrix) {
      return {
        allTrips: [],
        displayedTrips: [],
        byGroup: {},
        byDestination: {},
        outboundLegsByGroup: {},
        inboundLegsByGroup: {},
        airlineCounts: {},
      };
    }
    return buildTripsFromMatrix(matrix, params, holidays, true);
  }, [matrix, params, holidays]);

  // Persist best daily prices per metro city into localStorage for long-term price verdict history
  useEffect(() => {
    if (!matrix || computed.allTrips.length === 0) return;
    recordRoutePrices(
      computed.displayedTrips.slice(0, 80).map((t) => ({
        metroKey: t.metroKey,
        day: t.outbound.day,
        currency: t.currency,
        price: t.totalPrice,
      }))
    );
  }, [matrix, computed.allTrips.length, computed.displayedTrips]);

  const filteredDisplayed = useMemo(() => {
    const q = destSearch.trim().toLowerCase();
    if (!q) return computed.displayedTrips;
    return computed.displayedTrips.filter(
      (t) =>
        (t.metroName || t.cityName).toLowerCase().includes(q) ||
        t.cityName.toLowerCase().includes(q) ||
        t.destinationName.toLowerCase().includes(q) ||
        t.outbound.destination.toLowerCase().includes(q) ||
        t.inbound.origin.toLowerCase().includes(q) ||
        t.countryName.toLowerCase().includes(q) ||
        t.outboundCarrierName.toLowerCase().includes(q) ||
        t.outboundCarrierCode.toLowerCase().includes(q)
    );
  }, [computed.displayedTrips, destSearch]);

  const sortedAirlinePills = useMemo(
    () => Object.entries(computed.airlineCounts).sort((a, b) => b[1].count - a[1].count),
    [computed.airlineCounts]
  );

  const stats = useMemo(() => {
    if (!matrix) return null;
    const cityCount = new Set(computed.allTrips.map((t) => t.metroKey)).size;
    const zeroLeaveCount = computed.allTrips.filter((t) => t.leaveDays === 0).length;
    const mixedCount = computed.allTrips.filter((t) => t.isMixedAirline).length;
    const cheapest = computed.allTrips.reduce<number | null>(
      (min, t) => (min === null || t.totalPrice < min ? t.totalPrice : min),
      null
    );
    return { cityCount, zeroLeaveCount, mixedCount, cheapest };
  }, [matrix, computed.allTrips]);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const toggleAirline = (key: string) => {
    setParams((prev) => {
      const exists = prev.selectedAirlines.includes(key);
      return {
        ...prev,
        selectedAirlines: exists
          ? prev.selectedAirlines.filter((k) => k !== key)
          : [...prev.selectedAirlines, key],
      };
    });
  };

  const toggleWeekday = (field: "outboundWeekdays" | "inboundWeekdays", day: number) => {
    setParams((prev) => {
      const exists = prev[field].includes(day);
      return {
        ...prev,
        [field]: exists ? prev[field].filter((d) => d !== day) : [...prev[field], day].sort(),
      };
    });
  };

  const applyRangeDays = (days: number) => {
    const start = getTodayLocalIso();
    const nextStart = addDaysIso(start, 7);
    const nextEnd = addDaysIso(nextStart, days);
    const next = { ...params, startDate: nextStart, endDate: nextEnd, activeWindow: null };
    setParams(next);
    void runSearch(false, next);
  };

  const holidayCountryFlag =
    HOLIDAY_COUNTRIES.find((c) => c.code === params.holidayCountry)?.flag ||
    countryCodeToFlag(params.holidayCountry);

  return (
    <div className="min-h-screen bg-[#f4f6fb] pb-16 transition-colors dark:bg-[#0b1120]">
      {/* Header */}
      <header className="border-b border-[#062b73] bg-[#073590] text-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f1c933] text-[#073590] shadow-sm">
              <Plane className="h-5 w-5 -rotate-12" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">
                FlightSmart
              </h1>
              <p className="text-xs text-blue-100 dark:text-slate-400">
                Cross-airline · Same-city airports · Price verdicts · Least holiday days
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 text-white transition hover:bg-white/25"
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              aria-label="Toggle dark mode"
            >
              {darkMode ? <Sun className="h-4 w-4 text-[#f1c933]" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#f1c933]" /> : <Share2 className="h-3.5 w-3.5" />}
              {copied ? "Link Copied!" : "Share Search"}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void runSearch(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f1c933] px-3 py-2 text-xs font-bold text-[#073590] shadow-sm transition hover:bg-[#ffd642] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="mx-auto flex max-w-6xl gap-1 px-4 pb-0 sm:px-6">
          {(
            [
              { id: "trips", label: "Round Trips", icon: Plane },
              { id: "day", label: "Departures on Day", icon: Calendar },
              { id: "watched", label: `Watched (${watched.length})`, icon: Star },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-t-xl px-4 py-2 text-xs font-bold transition ${
                tab === id
                  ? "bg-[#f4f6fb] text-[#073590] dark:bg-[#0b1120] dark:text-sky-300"
                  : "text-blue-100 hover:bg-white/10 dark:text-slate-400"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 sm:px-6">
        {/* Search Control Card */}
        <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="grid gap-4 md:grid-cols-12">
            <div className="md:col-span-5">
              <OriginPicker
                selectedOrigins={params.origins}
                airports={airports}
                onChange={(origins) => setParams((p) => ({ ...p, origins }))}
              />
            </div>

            <div className="md:col-span-4">
              <label className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-300">
                Travel Period
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={params.startDate}
                  onChange={(e) =>
                    setParams((p) => ({ ...p, startDate: e.target.value, activeWindow: null }))
                  }
                  className="h-[42px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm shadow-sm focus:border-[#073590] focus:ring-2 focus:ring-[#073590]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <input
                  type="date"
                  value={params.endDate}
                  onChange={(e) =>
                    setParams((p) => ({ ...p, endDate: e.target.value, activeWindow: null }))
                  }
                  className="h-[42px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm shadow-sm focus:border-[#073590] focus:ring-2 focus:ring-[#073590]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {[
                  { label: "30d", days: 30 },
                  { label: "2 mo", days: 60 },
                  { label: "3 mo", days: 90 },
                  { label: "6 mo", days: 180 },
                ].map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    onClick={() => applyRangeDays(r.days)}
                    className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-300">
                Nights &amp; Currency
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={21}
                  value={params.minNights}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      minNights: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-[42px] w-16 rounded-xl border border-slate-200 bg-white px-2 text-center text-sm shadow-sm focus:border-[#073590] focus:outline-none tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={params.maxNights}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      maxNights: Math.max(p.minNights, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-[42px] w-16 rounded-xl border border-slate-200 bg-white px-2 text-center text-sm shadow-sm focus:border-[#073590] focus:outline-none tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <select
                  value={params.currency}
                  onChange={(e) => setParams((p) => ({ ...p, currency: e.target.value }))}
                  className="h-[42px] flex-1 rounded-xl border border-slate-200 bg-white px-2 text-sm font-semibold shadow-sm focus:border-[#073590] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="EUR">EUR €</option>
                  <option value="GBP">GBP £</option>
                  <option value="PLN">PLN zł</option>
                </select>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={params.allowCrossAirline}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, allowCrossAirline: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#073590]"
                  />
                  Mix airlines
                </label>
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={params.allowMetroPairing}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, allowMetroPairing: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#073590]"
                  />
                  Same-city swaps
                </label>
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={params.allowOpenJaw}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, allowOpenJaw: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#073590]"
                  />
                  Mix origins
                </label>
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={params.includeOtherAirlines}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, includeOtherAirlines: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#073590]"
                  />
                  All airlines
                </label>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Holidays:
                </label>
                <select
                  value={params.holidayCountry}
                  onChange={(e) =>
                    setParams((p) => ({ ...p, holidayCountry: e.target.value }))
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-[#073590] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {HOLIDAY_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              {stats && !loading && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {stats.cityCount} cities
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {computed.allTrips.length} trips
                  </span>
                  {stats.mixedCount > 0 && (
                    <span className="rounded-full bg-violet-100 px-2.5 py-1 font-semibold text-violet-800 dark:bg-violet-950/60 dark:text-violet-200">
                      {stats.mixedCount} mixed-airline
                    </span>
                  )}
                  {stats.zeroLeaveCount > 0 && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                      {stats.zeroLeaveCount} with 0 leave
                    </span>
                  )}
                  {stats.cheapest !== null && (
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                      from {currencySymbol(params.currency)}
                      {Math.round(stats.cheapest)}
                    </span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void runSearch(false)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-[#073590] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#0a45bd] disabled:opacity-60"
            >
              <Search className="h-4 w-4" />
              {loading ? "Scanning Airlines…" : "Find Best Flights"}
            </button>
          </div>

          {loading && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-xs text-slate-600 tabular-nums dark:text-slate-300">
                <span>{progressText}</span>
                <span className="font-semibold text-[#073590] dark:text-sky-400">
                  {progressPct}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#073590] via-fuchsia-500 to-sky-500 transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}
        </section>

        {error && (
          <div className="mb-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {tab === "watched" ? (
          <WatchedView
            watched={watched}
            liveTrips={computed.allTrips}
            onRemove={(id) => setWatched((prev) => removeWatchedTrip(prev, id))}
          />
        ) : tab === "day" ? (
          <DayDeparturesView matrix={matrix} params={params} />
        ) : (
          <>
            <HolidayBanner
              opportunities={opportunities}
              activeWindow={params.activeWindow}
              countryFlag={holidayCountryFlag}
              onSelect={(w) => setParams((p) => ({ ...p, activeWindow: w }))}
            />

            {/* Instant Filter & Sort Bar */}
            <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: "All Direct" },
                      { id: "warm", label: "☀️ Warm / South" },
                      { id: "islands", label: "🏝️ Islands" },
                      { id: "cities", label: "🏛️ City Breaks" },
                    ] as Array<{ id: DestinationPreset; label: string }>
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, preset: preset.id }))}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                        params.preset === preset.id
                          ? "bg-[#073590] text-white shadow-sm"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={destSearch}
                    onChange={(e) => setDestSearch(e.target.value)}
                    placeholder="Filter city, airport, airline…"
                    className="h-9 w-48 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs focus:border-[#073590] focus:bg-white focus:outline-none sm:w-56 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-800"
                  />
                  <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setDisplayView("list")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                        displayView === "list"
                          ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                      List
                    </button>
                    <button
                      type="button"
                      onClick={() => setDisplayView("map")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                        displayView === "map"
                          ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      <MapIcon className="h-3.5 w-3.5" />
                      Map
                    </button>
                  </div>
                </div>
              </div>

              {/* Airlines Filter Pills */}
              {sortedAirlinePills.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <span className="mr-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Airlines:
                  </span>
                  <button
                    type="button"
                    onClick={() => setParams((p) => ({ ...p, selectedAirlines: [] }))}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                      params.selectedAirlines.length === 0
                        ? "border-slate-900 bg-slate-900 text-white dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    All
                  </button>
                  {sortedAirlinePills.map(([key, info]) => {
                    const active = params.selectedAirlines.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleAirline(key)}
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums transition ${
                          active
                            ? "border-slate-900 bg-slate-900 text-white shadow-sm dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950"
                            : `${info.badgeClass} hover:opacity-85`
                        }`}
                      >
                        {info.label} ({info.count})
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Leave:
                  </span>
                  {[
                    { label: "Any", val: null },
                    { label: "0!", val: 0 },
                    { label: "≤1", val: 1 },
                    { label: "≤2", val: 2 },
                    { label: "≤3", val: 3 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, maxLeaveDays: opt.val }))}
                      className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
                        params.maxLeaveDays === opt.val
                          ? opt.val === 0
                            ? "bg-emerald-600 text-white"
                            : "bg-[#073590] text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                    Max {currencySymbol(params.currency)}
                    {params.maxPrice ?? "∞"}
                  </span>
                  <input
                    type="range"
                    min={40}
                    max={500}
                    step={10}
                    value={params.maxPrice ?? 500}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setParams((p) => ({ ...p, maxPrice: val >= 500 ? null : val }));
                    }}
                    className="w-28 accent-[#073590]"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={params.avoidRedeye}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, avoidRedeye: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#073590]"
                  />
                  No red-eyes (≥06:30)
                </label>

                <button
                  type="button"
                  onClick={() => setShowWorkRules((v) => !v)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Work &amp; Weekday Rules
                </button>
              </div>

              {showWorkRules && (
                <div className="mt-3 grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Free eve departure ≥
                    </label>
                    <select
                      value={params.freeDepartureAfter ?? "off"}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          freeDepartureAfter: e.target.value === "off" ? null : e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="16:00">16:00</option>
                      <option value="17:00">17:00</option>
                      <option value="18:00">18:00</option>
                      <option value="19:00">19:00</option>
                      <option value="off">Off (always count day)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Free morning landing &lt;
                    </label>
                    <select
                      value={params.freeArrivalBefore ?? "off"}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          freeArrivalBefore: e.target.value === "off" ? null : e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="09:00">09:00</option>
                      <option value="08:30">08:30</option>
                      <option value="08:00">08:00</option>
                      <option value="off">Off (always count day)</option>
                    </select>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <span>Outbound days</span>
                      <button
                        type="button"
                        onClick={() => setParams((p) => ({ ...p, outboundWeekdays: [] }))}
                        className="text-[#073590] hover:underline dark:text-sky-400"
                      >
                        Any
                      </button>
                    </div>
                    <div className="flex gap-1">
                      {WEEKDAYS.map((lbl, idx) => (
                        <button
                          key={`out-${idx}`}
                          type="button"
                          onClick={() => toggleWeekday("outboundWeekdays", idx)}
                          className={`h-7 flex-1 rounded-md text-[11px] font-bold transition ${
                            params.outboundWeekdays.includes(idx)
                              ? "bg-[#073590] text-white"
                              : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <span>Return days</span>
                      <button
                        type="button"
                        onClick={() => setParams((p) => ({ ...p, inboundWeekdays: [] }))}
                        className="text-[#073590] hover:underline dark:text-sky-400"
                      >
                        Any
                      </button>
                    </div>
                    <div className="flex gap-1">
                      {WEEKDAYS.map((lbl, idx) => (
                        <button
                          key={`in-${idx}`}
                          type="button"
                          onClick={() => toggleWeekday("inboundWeekdays", idx)}
                          className={`h-7 flex-1 rounded-md text-[11px] font-bold transition ${
                            params.inboundWeekdays.includes(idx)
                              ? "bg-emerald-600 text-white"
                              : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Sort Tabs + View Mode */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1">
                  <SlidersHorizontal className="mr-1 h-3.5 w-3.5 text-slate-400" />
                  {(
                    [
                      { id: "overall", label: "✨ Best Overall" },
                      { id: "leave", label: "🎯 Least Leave" },
                      { id: "price", label: "💰 Cheapest" },
                      { id: "value", label: "📊 Best / Day" },
                      { id: "timing", label: "⏰ Best Timing" },
                      { id: "date", label: "📅 Soonest" },
                    ] as Array<{ id: SortBy; label: string }>
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, sortBy: s.id }))}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        params.sortBy === s.id
                          ? "bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950"
                          : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={params.weightsPreset}
                    onChange={(e) =>
                      setParams((p) => ({
                        ...p,
                        weightsPreset: e.target.value as WeightsPreset,
                      }))
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="balanced">Balanced Score</option>
                    <option value="budget">Prioritize Price</option>
                    <option value="leave">Prioritize Leave</option>
                    <option value="timing">Prioritize Timing</option>
                  </select>

                  <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, viewMode: "best_per_dest" }))}
                      className={`rounded-md px-2 py-1 transition ${
                        params.viewMode === "best_per_dest"
                          ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      Best / City
                    </button>
                    <button
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, viewMode: "all" }))}
                      className={`rounded-md px-2 py-1 transition ${
                        params.viewMode === "all"
                          ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      All Trips
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Results: Map or List */}
            {filteredDisplayed.length > 0 ? (
              displayView === "map" ? (
                <Suspense
                  fallback={
                    <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900">
                      Loading interactive map…
                    </div>
                  }
                >
                  <LazyRouteMap
                    trips={filteredDisplayed}
                    onSelectCity={(city) => {
                      setDestSearch(city);
                      setDisplayView("list");
                    }}
                  />
                </Suspense>
              ) : (
                <div className="space-y-3.5">
                  {filteredDisplayed.slice(0, 60).map((trip) => {
                    const gkey = params.allowMetroPairing
                      ? trip.metroKey
                      : trip.outbound.destination;
                    return (
                      <TripCard
                        key={trip.id}
                        trip={trip}
                        alternatives={computed.byGroup[gkey] || []}
                        outboundLegs={computed.outboundLegsByGroup[gkey] || []}
                        inboundLegs={computed.inboundLegsByGroup[gkey] || []}
                        routeMeta={matrix?.routeMeta || {}}
                        holidays={holidays}
                        freeDepartureAfter={params.freeDepartureAfter}
                        freeArrivalBefore={params.freeArrivalBefore}
                        showAlternativesButton={params.viewMode === "best_per_dest"}
                        isWatched={isTripWatched(watched, trip)}
                        onToggleWatch={(t) => setWatched((prev) => toggleWatchTrip(prev, t))}
                      />
                    );
                  })}
                  {filteredDisplayed.length > 60 && (
                    <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      Showing top 60 of {filteredDisplayed.length} results. Narrow your filters or price cap to see specific deals.
                    </p>
                  )}
                </div>
              )
            ) : !loading && matrix ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <p className="text-base font-bold text-slate-800 dark:text-slate-100">
                  No trips match your current filters
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Try raising the max price, allowing more leave days, or clearing the airline/holiday filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setDestSearch("");
                    setParams((p) => ({
                      ...p,
                      maxPrice: null,
                      maxLeaveDays: null,
                      preset: "all",
                      selectedAirlines: [],
                      activeWindow: null,
                      outboundWeekdays: [],
                      inboundWeekdays: [],
                      avoidRedeye: false,
                    }));
                  }}
                  className="mt-4 rounded-xl bg-[#073590] px-4 py-2 text-xs font-bold text-white hover:bg-[#0a45bd]"
                >
                  Reset Filters
                </button>
              </div>
            ) : null}
          </>
        )}

        <footer className="mt-10 border-t border-slate-200 pt-5 text-center text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">
          Direct Ryanair fares via Ryanair&apos;s public monthly calendar · Wizz Air, airBaltic,
          Norwegian, easyJet, Vueling, Transavia, SAS &amp; cross-airline one-way legs via Kiwi.com
          public API · Booking links always go directly to airlines or Google Flights · Public
          holidays via Nager.Date
        </footer>
      </main>
    </div>
  );
}
