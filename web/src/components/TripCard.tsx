import { useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  PlaneLanding,
  PlaneTakeoff,
  Sparkles,
} from "lucide-react";
import { formatCompactDay, formatShortDay, formatTimeHHMM } from "../engine/datetime";
import { countryCodeToFlag, formatMoney, getAirlineGroup } from "../engine/scoring";
import type { DailyFare, DayBreakdown, ScoredTrip } from "../engine/types";

interface TripCardProps {
  trip: ScoredTrip;
  alternatives: ScoredTrip[];
  outboundDaily: DailyFare[];
  inboundDaily: DailyFare[];
  showAlternativesButton: boolean;
}

function DayPill({ item }: { item: DayBreakdown }) {
  const styles: Record<DayBreakdown["kind"], { bg: string; label: string }> = {
    weekend: {
      bg: "bg-slate-100 text-slate-600 border-slate-200",
      label: "Wknd",
    },
    holiday: {
      bg: "bg-purple-100 text-purple-800 border-purple-200",
      label: "Holiday",
    },
    free_departure: {
      bg: "bg-emerald-100 text-emerald-800 border-emerald-200",
      label: "Eve free",
    },
    free_arrival: {
      bg: "bg-teal-100 text-teal-800 border-teal-200",
      label: "AM free",
    },
    leave: {
      bg: "bg-amber-100 text-amber-900 border-amber-300",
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

function PriceSparkBar({
  label,
  fares,
  selectedDay,
  currency,
}: {
  label: string;
  fares: DailyFare[];
  selectedDay: string;
  currency: string;
}) {
  const { items, maxPrice } = useMemo(() => {
    const byDay: Record<string, { day: string; origin: string; price: number }> = {};
    for (const f of fares) {
      if (f.price === null) continue;
      if (!byDay[f.day] || f.price < byDay[f.day].price) {
        byDay[f.day] = { day: f.day, origin: f.origin, price: f.price };
      }
    }
    const sorted = Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day));
    const sliced = sorted.slice(0, 28);
    const maxP = sliced.reduce((m, f) => Math.max(m, f.price), 1);
    return { items: sliced, maxPrice: maxP };
  }, [fares]);

  if (items.length === 0) return null;

  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600">
        <span>{label}</span>
        <span className="font-normal text-slate-400">
          Ryanair daily lowest ({items.length} days)
        </span>
      </div>
      <div className="flex h-12 items-end gap-[2px] rounded-lg bg-slate-100/80 p-1.5">
        {items.map((f) => {
          const pct = Math.max(12, Math.round((f.price / maxPrice) * 100));
          const isSelected = f.day === selectedDay;
          return (
            <div
              key={`${f.origin}-${f.day}`}
              title={`${formatShortDay(f.day)}: ${formatMoney(f.price, currency)}`}
              className={`flex-1 rounded-t-sm transition ${
                isSelected ? "bg-[#073590]" : "bg-sky-300/80 hover:bg-sky-500"
              }`}
              style={{ height: `${pct}%` }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function TripCard({
  trip,
  alternatives,
  outboundDaily,
  inboundDaily,
  showAlternativesButton,
}: TripCardProps) {
  const [expanded, setExpanded] = useState(false);

  const leaveBadgeClass =
    trip.leaveDays === 0
      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
      : trip.leaveDays === 1
        ? "bg-sky-100 text-sky-800 border-sky-200"
        : "bg-amber-100 text-amber-900 border-amber-200";

  const scoreColor =
    trip.overallScore >= 80
      ? "bg-emerald-600 text-white"
      : trip.overallScore >= 65
        ? "bg-[#073590] text-white"
        : "bg-slate-600 text-white";

  const outAirline = getAirlineGroup(trip.outboundCarrierCode, trip.outboundCarrierName);
  const inAirline = getAirlineGroup(trip.inboundCarrierCode, trip.inboundCarrierName);
  const hasLegPrices = trip.outbound.price !== null && trip.inbound.price !== null;

  const otherAlts = alternatives.filter((a) => a.id !== trip.id).slice(0, 10);
  const uniqueHolidays = Array.from(new Set(trip.publicHolidaysUsed));

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md">
      <div className="p-4 sm:p-5">
        {/* Top Row: Destination + Price */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xl leading-none">{countryCodeToFlag(trip.countryCode)}</span>
              <h3 className="text-lg font-bold tracking-tight text-slate-900">
                {trip.cityName}
              </h3>
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-600">
                {trip.outbound.destination}
              </span>
              {trip.isMixedAirline ? (
                <span className="rounded-full border border-violet-200 bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800">
                  Mixed: {trip.outboundCarrierCode} + {trip.inboundCarrierCode}
                </span>
              ) : (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${outAirline.badgeClass}`}
                >
                  {outAirline.label}
                </span>
              )}
              {trip.isOpenJaw && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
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
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {trip.destinationName} · {trip.countryName}
            </p>
          </div>

          <div className="text-right">
            <div className="text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">
              {formatMoney(trip.totalPrice, trip.currency)}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {hasLegPrices
                ? `${formatMoney(trip.outbound.price!, trip.currency)} out · ${formatMoney(trip.inbound.price!, trip.currency)} back`
                : `Direct round-trip · via Kiwi`}
            </div>
            <div className="text-[11px] font-medium text-emerald-700 tabular-nums">
              {formatMoney(trip.pricePerUsableDay, trip.currency)} / usable day
            </div>
          </div>
        </div>

        {/* Key Metric Pills */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${leaveBadgeClass}`}
          >
            {trip.leaveDays === 0
              ? "0 leave days 🎉"
              : trip.leaveDays === 1
                ? "1 leave day"
                : `${trip.leaveDays} leave days`}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 tabular-nums">
            <Clock className="h-3 w-3 text-slate-500" />
            {trip.usableDestDays.toFixed(1)} usable days · {trip.nights} night
            {trip.nights === 1 ? "" : "s"}
          </span>
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 tabular-nums">
            Timing {Math.round(trip.timingScore)}/100
          </span>
          {uniqueHolidays.length > 0 && (
            <span className="inline-flex items-center rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-800">
              🎉 {uniqueHolidays.join(", ")}
            </span>
          )}
        </div>

        {/* Flight Legs */}
        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase">
                <PlaneTakeoff className="h-3.5 w-3.5 text-[#073590]" />
                Outbound · {formatShortDay(trip.outbound.departureTime)}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-slate-900 tabular-nums">
                <span>{trip.outbound.origin}</span>
                <span>{formatTimeHHMM(trip.outbound.departureTime)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <span>{trip.outbound.destination}</span>
                <span>{formatTimeHHMM(trip.outbound.arrivalTime)}</span>
              </div>
            </div>
            <span className="shrink-0 text-right text-xs font-semibold text-slate-600 tabular-nums">
              {trip.outbound.price !== null
                ? formatMoney(trip.outbound.price, trip.currency)
                : trip.outbound.flightNumber || outAirline.short}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase">
                <PlaneLanding className="h-3.5 w-3.5 text-emerald-700" />
                Return · {formatShortDay(trip.inbound.departureTime)}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-slate-900 tabular-nums">
                <span>{trip.inbound.origin}</span>
                <span>{formatTimeHHMM(trip.inbound.departureTime)}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                <span>{trip.inbound.destination}</span>
                <span>{formatTimeHHMM(trip.inbound.arrivalTime)}</span>
              </div>
            </div>
            <span className="shrink-0 text-right text-xs font-semibold text-slate-600 tabular-nums">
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
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div>
            {showAlternativesButton && otherAlts.length > 0 ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#073590] transition hover:bg-[#073590]/10"
              >
                {expanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
                {expanded ? "Hide" : "Show"} {otherAlts.length} more date
                {otherAlts.length === 1 ? "" : "s"} &amp; price chart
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
                  idx === 0
                    ? link.kind === "direct"
                      ? "bg-[#073590] text-white hover:bg-[#0a45bd]"
                      : "bg-emerald-700 text-white hover:bg-emerald-800"
                    : link.kind === "kiwi"
                      ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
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

      {/* Expandable Alternatives + Mini Price Chart */}
      {expanded && (
        <div className="border-t border-slate-200 bg-slate-50/70 p-4 sm:p-5">
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <PriceSparkBar
              label={`Outbound (${trip.outbound.origin}→${trip.outbound.destination})`}
              fares={outboundDaily}
              selectedDay={trip.outbound.day}
              currency={trip.currency}
            />
            <PriceSparkBar
              label={`Return (${trip.inbound.origin}→${trip.inbound.destination})`}
              fares={inboundDaily}
              selectedDay={trip.inbound.day}
              currency={trip.currency}
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase">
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
              <tbody className="divide-y divide-slate-200/70">
                {otherAlts.map((alt) => {
                  const altAirline = getAirlineGroup(
                    alt.outboundCarrierCode,
                    alt.outboundCarrierName
                  );
                  return (
                    <tr key={alt.id} className="hover:bg-white">
                      <td className="py-2 pr-3">
                        {alt.isMixedAirline ? (
                          <span className="rounded border border-violet-200 bg-violet-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-800">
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
                      <td className="py-2 pr-3 font-medium text-slate-800 tabular-nums">
                        {alt.outbound.origin} {formatShortDay(alt.outbound.departureTime)}{" "}
                        {formatTimeHHMM(alt.outbound.departureTime)}→
                        {formatTimeHHMM(alt.outbound.arrivalTime)}
                      </td>
                      <td className="py-2 pr-3 font-medium text-slate-800 tabular-nums">
                        {alt.inbound.destination} {formatShortDay(alt.inbound.departureTime)}{" "}
                        {formatTimeHHMM(alt.inbound.departureTime)}→
                        {formatTimeHHMM(alt.inbound.arrivalTime)}
                      </td>
                      <td className="py-2 pr-3 text-slate-600 tabular-nums">{alt.nights}n</td>
                      <td className="py-2 pr-3 tabular-nums">
                        <span
                          className={`rounded-full px-2 py-0.5 font-semibold ${
                            alt.leaveDays === 0
                              ? "bg-emerald-100 text-emerald-800"
                              : alt.leaveDays === 1
                                ? "bg-sky-100 text-sky-800"
                                : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {alt.leaveDays}d
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-600 tabular-nums">
                        {Math.round(alt.timingScore)}
                      </td>
                      <td className="py-2 pr-3 font-bold text-slate-900 tabular-nums">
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
                              idx > 0 ? "ml-2 text-slate-500" : "text-[#073590]"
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
        </div>
      )}
    </article>
  );
}
