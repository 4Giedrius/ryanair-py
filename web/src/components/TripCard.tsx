import { useState } from "react";
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  List,
  PlaneLanding,
  PlaneTakeoff,
  Sparkles,
  Star,
} from "lucide-react";
import { formatCompactDay, formatShortDay, formatTimeHHMM } from "../engine/datetime";
import { verdictBadgeStyle } from "../engine/pricing";
import { countryCodeToFlag, formatMoney, getAirlineGroup } from "../engine/scoring";
import type { DailyFare, DayBreakdown, RouteInfo, ScoredTrip } from "../engine/types";
import { RouteCalendar } from "./RouteCalendar";

interface TripCardProps {
  trip: ScoredTrip;
  alternatives: ScoredTrip[];
  outboundLegs: DailyFare[];
  inboundLegs: DailyFare[];
  routeMeta: Record<string, RouteInfo>;
  holidays: Record<string, string>;
  freeDepartureAfter: string | null;
  freeArrivalBefore: string | null;
  showAlternativesButton: boolean;
  isWatched: boolean;
  onToggleWatch: (trip: ScoredTrip) => void;
}

function DayPill({ item }: { item: DayBreakdown }) {
  const styles: Record<DayBreakdown["kind"], { bg: string; label: string }> = {
    weekend: {
      bg: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
      label: "Wknd",
    },
    holiday: {
      bg: "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-800",
      label: "Holiday",
    },
    free_departure: {
      bg: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800",
      label: "Eve free",
    },
    free_arrival: {
      bg: "bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800",
      label: "AM free",
    },
    leave: {
      bg: "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800",
      label: "Leave",
    },
  };
  const st = styles[item.kind];
  const title = item.holidayName
    ? `${formatShortDay(item.day)} — ${item.holidayName}`
    : formatShortDay(item.day);

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${st.bg}`}
    >
      <span className="font-semibold">{formatCompactDay(item.day)}</span>
      <span className="opacity-80">
        · {item.holidayName && item.kind === "holiday" ? item.holidayName.slice(0, 12) : st.label}
      </span>
    </span>
  );
}

export function TripCard({
  trip,
  alternatives,
  outboundLegs,
  inboundLegs,
  routeMeta,
  holidays,
  freeDepartureAfter,
  freeArrivalBefore,
  showAlternativesButton,
  isWatched,
  onToggleWatch,
}: TripCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"calendar" | "dates">("calendar");

  const leaveBadgeClass =
    trip.leaveDays === 0
      ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800"
      : trip.leaveDays === 1
        ? "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800"
        : "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800";

  const scoreColor =
    trip.overallScore >= 80
      ? "bg-emerald-600 text-white"
      : trip.overallScore >= 65
        ? "bg-[#073590] text-white dark:bg-sky-600"
        : "bg-slate-600 text-white";

  const outAirline = getAirlineGroup(trip.outboundCarrierCode, trip.outboundCarrierName);
  const inAirline = getAirlineGroup(trip.inboundCarrierCode, trip.inboundCarrierName);
  const hasLegPrices = trip.outbound.price !== null && trip.inbound.price !== null;
  const verdict = trip.priceRating ? verdictBadgeStyle(trip.priceRating.verdict) : null;

  const otherAlts = alternatives.filter((a) => a.id !== trip.id).slice(0, 12);
  const uniqueHolidays = Array.from(new Set(trip.publicHolidaysUsed));
  const titleCity = trip.metroName || trip.cityName;

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700">
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xl leading-none">{countryCodeToFlag(trip.countryCode)}</span>
              <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                {titleCity}
              </h3>
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {trip.isDestAirportSwap
                  ? `${trip.outbound.destination} / ${trip.inbound.origin}`
                  : trip.outbound.destination}
              </span>
              {trip.isMixedAirline ? (
                <span className="rounded-full border border-violet-200 bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200">
                  Mixed: {trip.outboundCarrierCode} + {trip.inboundCarrierCode}
                </span>
              ) : (
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${outAirline.badgeClass}`}>
                  {outAirline.label}
                </span>
              )}
              {trip.isDestAirportSwap && (
                <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-200">
                  In {trip.outbound.destination} · Out {trip.inbound.origin}
                </span>
              )}
              {trip.isOpenJaw && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  Open-Jaw ({trip.outbound.origin} → / ← {trip.inbound.destination})
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${scoreColor}`}
                title={`Score breakdown — Price: ${trip.priceScore}, Leave: ${trip.leaveScore}, Timing: ${trip.timingScore}`}
              >
                <Sparkles className="h-3 w-3" />
                {trip.overallScore.toFixed(0)}
              </span>
              <button
                type="button"
                onClick={() => onToggleWatch(trip)}
                className={`rounded-full p-1 transition ${
                  isWatched
                    ? "text-amber-500 hover:text-amber-600"
                    : "text-slate-300 hover:text-amber-400 dark:text-slate-600"
                }`}
                title={isWatched ? "Remove from watched" : "Watch this trip price"}
                aria-label={isWatched ? "Unwatch trip" : "Watch trip"}
              >
                <Star className={`h-4 w-4 ${isWatched ? "fill-current" : ""}`} />
              </button>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {trip.destinationName} · {trip.countryName}
              {trip.priceRating?.median
                ? ` · Typical ${formatMoney(trip.priceRating.median, trip.currency)} (${trip.priceRating.sampleCount} fares)`
                : ""}
            </p>
          </div>

          <div className="text-right">
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums dark:text-white">
              {formatMoney(trip.totalPrice, trip.currency)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {hasLegPrices
                ? `${formatMoney(trip.outbound.price!, trip.currency)} out · ${formatMoney(trip.inbound.price!, trip.currency)} back`
                : trip.isMixedAirline
                  ? "Direct · mixed airlines"
                  : "Direct round-trip"}
            </div>
            <div className="text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
              {formatMoney(trip.pricePerUsableDay, trip.currency)} / usable day
            </div>
          </div>
        </div>

        {/* Key Metric Pills */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${leaveBadgeClass}`}>
            {trip.leaveDays === 0
              ? "0 leave days 🎉"
              : trip.leaveDays === 1
                ? "1 leave day"
                : `${trip.leaveDays} leave days`}
          </span>
          {verdict && verdict.label && trip.priceRating && trip.priceRating.verdict !== "typical" && (
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${verdict.className}`}>
              {verdict.label}
              {trip.priceRating.deltaPct !== 0
                ? ` · ${trip.priceRating.deltaPct > 0 ? "+" : ""}${trip.priceRating.deltaPct}%`
                : ""}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Clock className="h-3 w-3 text-slate-500 dark:text-slate-400" />
            {trip.usableDestDays.toFixed(1)} usable days · {trip.nights} night
            {trip.nights === 1 ? "" : "s"}
          </span>
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Timing {Math.round(trip.timingScore)}/100
          </span>
          {uniqueHolidays.length > 0 && (
            <span className="inline-flex items-center rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-800 dark:border-purple-800 dark:bg-purple-950/60 dark:text-purple-200">
              🎉 {uniqueHolidays.join(", ")}
            </span>
          )}
        </div>

        {/* Flight Legs */}
        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/60">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
                <PlaneTakeoff className="h-3.5 w-3.5 text-[#073590] dark:text-sky-400" />
                Outbound · {formatShortDay(trip.outbound.departureTime)} · {outAirline.short}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                <span>{trip.outbound.origin}</span>
                <span>{formatTimeHHMM(trip.outbound.departureTime)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <span>{trip.outbound.destination}</span>
                <span>{formatTimeHHMM(trip.outbound.arrivalTime)}</span>
              </div>
            </div>
            <span className="shrink-0 text-right text-xs font-semibold text-slate-600 tabular-nums dark:text-slate-300">
              {trip.outbound.price !== null
                ? formatMoney(trip.outbound.price, trip.currency)
                : trip.outbound.flightNumber || outAirline.short}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/60">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
                <PlaneLanding className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                Return · {formatShortDay(trip.inbound.departureTime)} · {inAirline.short}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                <span>{trip.inbound.origin}</span>
                <span>{formatTimeHHMM(trip.inbound.departureTime)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <span>{trip.inbound.destination}</span>
                <span>{formatTimeHHMM(trip.inbound.arrivalTime)}</span>
              </div>
            </div>
            <span className="shrink-0 text-right text-xs font-semibold text-slate-600 tabular-nums dark:text-slate-300">
              {trip.inbound.price !== null
                ? formatMoney(trip.inbound.price, trip.currency)
                : trip.inbound.flightNumber || inAirline.short}
            </span>
          </div>
        </div>

        {/* Day-by-Day Strip */}
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {trip.dayBreakdown.map((d) => (
            <DayPill key={d.day} item={d} />
          ))}
        </div>

        {/* Footer Actions */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div>
            {showAlternativesButton ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#073590] transition hover:bg-[#073590]/10 dark:text-sky-400 dark:hover:bg-sky-900/40"
              >
                {expanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
                {expanded ? "Hide" : "Calendar"}
                {otherAlts.length > 0 ? ` & ${otherAlts.length} more dates` : ""}
              </button>
            ) : (
              <div className="flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
                <span>Price {Math.round(trip.priceScore)}</span>
                <span>Leave {Math.round(trip.leaveScore)}</span>
                <span>Timing {Math.round(trip.timingScore)}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {trip.bookingLinks.map((link, idx) => (
              <a
                key={`${link.label}-${idx}`}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold shadow-sm transition ${
                  link.kind === "google"
                    ? "border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                    : idx === 0
                      ? "bg-[#073590] text-white hover:bg-[#0a45bd]"
                      : "bg-emerald-700 text-white hover:bg-emerald-800"
                }`}
              >
                {link.label}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* Expandable Price Calendar & Alternatives Drawer */}
      {expanded && (
        <div className="border-t border-slate-200 bg-slate-50/70 p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="mb-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerTab("calendar")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                drawerTab === "calendar"
                  ? "bg-[#073590] text-white"
                  : "bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              Price Calendar
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab("dates")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                drawerTab === "dates"
                  ? "bg-[#073590] text-white"
                  : "bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Top Dates ({otherAlts.length})
            </button>
          </div>

          {drawerTab === "calendar" ? (
            <RouteCalendar
              metroName={titleCity}
              outboundLegs={outboundLegs}
              inboundLegs={inboundLegs}
              routeMeta={routeMeta}
              initialOutDay={trip.outbound.day}
              initialInDay={trip.inbound.day}
              currency={trip.currency}
              holidays={holidays}
              freeDepartureAfter={freeDepartureAfter}
              freeArrivalBefore={freeArrivalBefore}
            />
          ) : otherAlts.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500">
              No additional matching dates in this filter range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-700 dark:text-slate-400">
                    <th className="py-1.5 pr-3">Airline</th>
                    <th className="py-1.5 pr-3">Outbound</th>
                    <th className="py-1.5 pr-3">Return</th>
                    <th className="py-1.5 pr-3">Nights</th>
                    <th className="py-1.5 pr-3">Leave</th>
                    <th className="py-1.5 pr-3">Timing</th>
                    <th className="py-1.5 pr-3">Price</th>
                    <th className="py-1.5 text-right">Book</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {otherAlts.map((alt) => {
                    const altAirline = getAirlineGroup(
                      alt.outboundCarrierCode,
                      alt.outboundCarrierName
                    );
                    return (
                      <tr key={alt.id} className="hover:bg-white dark:hover:bg-slate-800/60">
                        <td className="py-2 pr-3">
                          {alt.isMixedAirline ? (
                            <span className="rounded border border-violet-200 bg-violet-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-800 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200">
                              {alt.outboundCarrierCode}/{alt.inboundCarrierCode}
                            </span>
                          ) : (
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${altAirline.badgeClass}`}
                              title={altAirline.label}
                            >
                              {alt.outboundCarrierCode}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-medium text-slate-800 tabular-nums dark:text-slate-200">
                          {alt.outbound.origin}→{alt.outbound.destination}{" "}
                          {formatShortDay(alt.outbound.departureTime)}{" "}
                          {formatTimeHHMM(alt.outbound.departureTime)}→
                          {formatTimeHHMM(alt.outbound.arrivalTime)}
                        </td>
                        <td className="py-2 pr-3 font-medium text-slate-800 tabular-nums dark:text-slate-200">
                          {alt.inbound.origin}→{alt.inbound.destination}{" "}
                          {formatShortDay(alt.inbound.departureTime)}{" "}
                          {formatTimeHHMM(alt.inbound.departureTime)}→
                          {formatTimeHHMM(alt.inbound.arrivalTime)}
                        </td>
                        <td className="py-2 pr-3 text-slate-600 tabular-nums dark:text-slate-300">
                          {alt.nights}n
                        </td>
                        <td className="py-2 pr-3 tabular-nums">
                          <span
                            className={`rounded-full px-2 py-0.5 font-semibold ${
                              alt.leaveDays === 0
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                                : alt.leaveDays === 1
                                  ? "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200"
                                  : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                            }`}
                          >
                            {alt.leaveDays}d
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-slate-600 tabular-nums dark:text-slate-300">
                          {Math.round(alt.timingScore)}
                        </td>
                        <td className="py-2 pr-3 font-bold text-slate-900 tabular-nums dark:text-white">
                          {formatMoney(alt.totalPrice, alt.currency)}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap">
                          {alt.bookingLinks.map((lnk, idx) => (
                            <a
                              key={`${lnk.label}-${idx}`}
                              href={lnk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`font-semibold hover:underline ${
                                idx > 0
                                  ? "ml-2 text-emerald-700 dark:text-emerald-400"
                                  : "text-[#073590] dark:text-sky-400"
                              }`}
                            >
                              {lnk.label.replace("Book on ", "")} ↗
                            </a>
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
