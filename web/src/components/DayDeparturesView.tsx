import { useMemo, useState } from "react";
import { ArrowRight, Calendar, ExternalLink, PlaneTakeoff } from "lucide-react";
import {
  addDaysIso,
  formatShortDay,
  formatTimeHHMM,
  getTodayLocalIso,
  weekdayMon0,
} from "../engine/datetime";
import { verdictBadgeStyle } from "../engine/pricing";
import {
  countryCodeToFlag,
  formatMoney,
  getAirlineGroup,
  getOneDayDepartures,
} from "../engine/scoring";
import type { FareMatrix, SearchFilterParams } from "../engine/types";

interface DayDeparturesViewProps {
  matrix: FareMatrix | null;
  params: SearchFilterParams;
}

function nextWeekdayIso(baseIso: string, targetMon0: number, weekOffset = 0): string {
  const cur = weekdayMon0(baseIso);
  let diff = (targetMon0 - cur + 7) % 7;
  if (diff === 0 && weekOffset === 0) diff = 0;
  return addDaysIso(baseIso, diff + weekOffset * 7);
}

export function DayDeparturesView({ matrix, params }: DayDeparturesViewProps) {
  const defaultDay = useMemo(() => {
    const start = params.startDate || getTodayLocalIso();
    return nextWeekdayIso(start, 4, 0); // first Friday in range
  }, [params.startDate]);

  const [dayIso, setDayIso] = useState(defaultDay);
  const [windowFilter, setWindowFilter] = useState<"all" | "evening" | "morning">("all");

  const quickDays = useMemo(() => {
    const base = params.startDate || getTodayLocalIso();
    return [
      { label: "First Fri", iso: nextWeekdayIso(base, 4, 0) },
      { label: "First Sat", iso: nextWeekdayIso(base, 5, 0) },
      { label: "Next Fri", iso: nextWeekdayIso(base, 4, 1) },
      { label: "Next Sat", iso: nextWeekdayIso(base, 5, 1) },
    ];
  }, [params.startDate]);

  const departures = useMemo(() => {
    if (!matrix) return [];
    return getOneDayDepartures(matrix, dayIso, params, windowFilter);
  }, [matrix, dayIso, params, windowFilter]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="h-4 w-4 text-[#073590] dark:text-sky-400" />
          <input
            type="date"
            value={dayIso}
            onChange={(e) => setDayIso(e.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold shadow-sm focus:border-[#073590] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
          {quickDays.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => setDayIso(q.iso)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                dayIso === q.iso
                  ? "bg-[#073590] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              {q.label} · {formatShortDay(q.iso)}
            </button>
          ))}
        </div>

        <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
          {(
            [
              { id: "all", label: "All day" },
              { id: "evening", label: "Eve ≥17:00" },
              { id: "morning", label: "AM <12:00" },
            ] as const
          ).map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setWindowFilter(w.id)}
              className={`rounded-md px-2.5 py-1 transition ${
                windowFilter === w.id
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {departures.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          No direct departures cached for <strong>{formatShortDay(dayIso)}</strong>. Try another date or widen your travel period above.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {departures.map((d) => {
            const ag = getAirlineGroup(d.fare.carrierCode, d.fare.carrierName);
            const verdict = verdictBadgeStyle(d.priceRating.verdict);
            return (
              <div
                key={`${d.fare.origin}-${d.fare.destination}-${d.fare.departureTime}-${d.fare.carrierCode}`}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300 hover:shadow-md dark:border-slate-700 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${ag.badgeClass}`}>
                      {ag.label}
                      {d.fare.flightNumber ? ` · ${d.fare.flightNumber}` : ""}
                    </span>
                    <div className="text-right text-lg font-extrabold text-slate-900 tabular-nums dark:text-white">
                      {formatMoney(d.fare.price ?? 0, d.fare.currency)}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <div>
                      <div className="font-mono text-xl font-black text-slate-900 dark:text-white">
                        {d.fare.origin}
                      </div>
                      <div className="text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                        {formatTimeHHMM(d.fare.departureTime)}
                      </div>
                    </div>
                    <div className="flex flex-col items-center px-2 text-slate-300 dark:text-slate-600">
                      <PlaneTakeoff className="h-4 w-4 text-[#073590] dark:text-sky-400" />
                      <ArrowRight className="h-3.5 w-3.5" />
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-xl font-black text-slate-900 dark:text-white">
                        {d.fare.destination}
                      </div>
                      <div className="text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                        {formatTimeHHMM(d.fare.arrivalTime)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <span>
                      {countryCodeToFlag(d.route.countryCode)} <strong>{d.metroName}</strong>
                    </span>
                    {verdict.label && d.priceRating.verdict !== "typical" && (
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${verdict.className}`}>
                        {verdict.label}
                        {d.priceRating.deltaPct !== 0
                          ? ` ${d.priceRating.deltaPct > 0 ? "+" : ""}${d.priceRating.deltaPct}%`
                          : ""}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3 border-t border-dashed border-slate-200 pt-2.5 dark:border-slate-700">
                  <a
                    href={d.bookingLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#073590] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#0a45bd]"
                  >
                    {d.bookingLink.label}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
