import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import {
  addDaysIso,
  diffHoursWallDateTime,
  formatShortDay,
  formatTimeHHMM,
  pad2,
  parseWallDate,
  weekdayMon0,
} from "../engine/datetime";
import { ratePrice } from "../engine/pricing";
import { formatMoney, getAirlineGroup, scoreTrip } from "../engine/scoring";
import type { DailyFare, RouteInfo } from "../engine/types";

interface RouteCalendarProps {
  metroName: string;
  outboundLegs: DailyFare[];
  inboundLegs: DailyFare[];
  routeMeta: Record<string, RouteInfo>;
  initialOutDay: string;
  initialInDay: string;
  currency: string;
  holidays: Record<string, string>;
  freeDepartureAfter: string | null;
  freeArrivalBefore: string | null;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DAY_HEADERS = ["M", "T", "W", "T", "F", "S", "S"];

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

function cheapestByDayMap(fares: DailyFare[]): Record<string, DailyFare> {
  const map: Record<string, DailyFare> = {};
  for (const f of fares) {
    if (f.price === null) continue;
    const prev = map[f.day];
    if (!prev || f.price < (prev.price ?? Infinity)) {
      map[f.day] = f;
    }
  }
  return map;
}

function cellTone(verdict: string, isSelected: boolean, isHoliday: boolean): string {
  if (isSelected) {
    return "bg-[#073590] text-white border-[#073590] ring-2 ring-[#073590]/30 dark:bg-sky-500 dark:text-slate-950 dark:border-sky-400";
  }
  if (verdict === "great") {
    return "bg-emerald-100/90 text-emerald-900 border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800";
  }
  if (verdict === "good") {
    return "bg-sky-100/80 text-sky-900 border-sky-200 hover:bg-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800";
  }
  if (verdict === "expensive") {
    return "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800";
  }
  if (isHoliday) {
    return "bg-purple-50 text-purple-900 border-purple-200 hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-200 dark:border-purple-800";
  }
  return "bg-white text-slate-800 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700";
}

function MonthGrid({
  title,
  year,
  month,
  faresByDay,
  allPrices,
  selectedDay,
  holidays,
  currency,
  onSelectDay,
  minDay,
}: {
  title: string;
  year: number;
  month: number;
  faresByDay: Record<string, DailyFare>;
  allPrices: number[];
  selectedDay: string;
  holidays: Record<string, string>;
  currency: string;
  onSelectDay: (day: string) => void;
  minDay?: string;
}) {
  const firstIso = `${year}-${pad2(month)}-01`;
  const leadingBlanks = weekdayMon0(firstIso);
  const totalDays = daysInMonth(year, month);

  return (
    <div className="rounded-xl border border-slate-200 bg-white/80 p-3 dark:border-slate-700 dark:bg-slate-900/60">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{title}</span>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {MONTH_NAMES[month - 1]} {year}
        </span>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400">
        {DAY_HEADERS.map((h, i) => (
          <div key={i}>{h}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {Array.from({ length: totalDays }).map((_, idx) => {
          const dayNum = idx + 1;
          const iso = `${year}-${pad2(month)}-${pad2(dayNum)}`;
          const fare = faresByDay[iso];
          const isHoliday = Boolean(holidays[iso]);
          const isDisabled = !fare || (minDay !== undefined && iso < minDay);
          const isSelected = iso === selectedDay;

          if (!fare || fare.price === null) {
            return (
              <div
                key={iso}
                title={holidays[iso] ? `${iso} — ${holidays[iso]}` : iso}
                className={`flex h-11 flex-col items-center justify-center rounded-lg border text-[11px] ${
                  isHoliday
                    ? "border-purple-200 bg-purple-50/50 text-purple-400 dark:border-purple-900 dark:bg-purple-950/20"
                    : "border-transparent bg-slate-50 text-slate-300 dark:bg-slate-800/40 dark:text-slate-600"
                }`}
              >
                <span>{dayNum}</span>
              </div>
            );
          }

          const rating = ratePrice(fare.price, allPrices);
          const ag = getAirlineGroup(fare.carrierCode, fare.carrierName);

          return (
            <button
              key={iso}
              type="button"
              disabled={isDisabled}
              onClick={() => onSelectDay(iso)}
              title={`${formatShortDay(iso)} · ${fare.origin}→${fare.destination} (${ag.label} ${formatTimeHHMM(fare.departureTime)})${holidays[iso] ? ` · 🎉 ${holidays[iso]}` : ""}`}
              className={`relative flex h-11 flex-col items-center justify-center rounded-lg border text-[10px] leading-tight transition disabled:opacity-40 ${cellTone(
                rating.verdict,
                isSelected,
                isHoliday
              )}`}
            >
              {isHoliday && !isSelected && (
                <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-purple-500" />
              )}
              <span className="font-bold tabular-nums">{dayNum}</span>
              <span className="font-semibold tabular-nums">
                {formatMoney(fare.price, currency)}
              </span>
              <span className="text-[8px] font-bold opacity-75">{ag.short}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RouteCalendar({
  metroName,
  outboundLegs,
  inboundLegs,
  routeMeta,
  initialOutDay,
  initialInDay,
  currency,
  holidays,
  freeDepartureAfter,
  freeArrivalBefore,
}: RouteCalendarProps) {
  const initParsed = parseWallDate(initialOutDay);
  const [ym, setYm] = useState({ year: initParsed.year, month: initParsed.month });
  const [selOutDay, setSelOutDay] = useState(initialOutDay);
  const [selInDay, setSelInDay] = useState(initialInDay);

  const outMap = useMemo(() => cheapestByDayMap(outboundLegs), [outboundLegs]);
  const inMap = useMemo(() => cheapestByDayMap(inboundLegs), [inboundLegs]);
  const outPrices = useMemo(
    () => outboundLegs.map((f) => f.price).filter((p): p is number => p !== null),
    [outboundLegs]
  );
  const inPrices = useMemo(
    () => inboundLegs.map((f) => f.price).filter((p): p is number => p !== null),
    [inboundLegs]
  );

  const previewTrip = useMemo(() => {
    const outF = outMap[selOutDay];
    const inF = inMap[selInDay];
    if (!outF || !inF || inF.day < outF.day) return null;
    if (diffHoursWallDateTime(outF.arrivalTime, inF.departureTime) <= 3) return null;
    const route = routeMeta[outF.destination];
    if (!route) return null;
    return scoreTrip(outF, inF, route, holidays, {
      freeDepartureAfter,
      freeArrivalBefore,
    });
  }, [outMap, inMap, selOutDay, selInDay, routeMeta, holidays, freeDepartureAfter, freeArrivalBefore]);

  const handleSelectOut = (day: string) => {
    setSelOutDay(day);
    if (selInDay < day || !inMap[selInDay]) {
      const nextValid = Object.keys(inMap)
        .filter((d) => d >= addDaysIso(day, 1))
        .sort()[0];
      if (nextValid) setSelInDay(nextValid);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Pick any outbound &amp; return day for <strong>{metroName}</strong> (all airlines &amp; city airports)
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setYm((p) => shiftMonth(p.year, p.month, -1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[105px] text-center text-xs font-bold text-slate-700 dark:text-slate-200">
            {MONTH_NAMES[ym.month - 1]} {ym.year}
          </span>
          <button
            type="button"
            onClick={() => setYm((p) => shiftMonth(p.year, p.month, 1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <MonthGrid
          title="Outbound (pick departure)"
          year={ym.year}
          month={ym.month}
          faresByDay={outMap}
          allPrices={outPrices}
          selectedDay={selOutDay}
          holidays={holidays}
          currency={currency}
          onSelectDay={handleSelectOut}
        />
        <MonthGrid
          title="Return (pick flight back)"
          year={ym.year}
          month={ym.month}
          faresByDay={inMap}
          allPrices={inPrices}
          selectedDay={selInDay}
          holidays={holidays}
          currency={currency}
          onSelectDay={setSelInDay}
          minDay={selOutDay}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded bg-emerald-200 dark:bg-emerald-800" /> Great</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded bg-sky-200 dark:bg-sky-800" /> Good</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded bg-rose-200 dark:bg-rose-800" /> Expensive</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-purple-500" /> Public Holiday</span>
      </div>

      {previewTrip ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#073590]/20 bg-[#073590]/5 p-3 dark:border-sky-800 dark:bg-sky-950/30">
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {previewTrip.outbound.origin}→{previewTrip.outbound.destination}{" "}
              {formatShortDay(previewTrip.outbound.departureTime)}{" "}
              {formatTimeHHMM(previewTrip.outbound.departureTime)} ({previewTrip.outboundCarrierCode})
              {"  /  "}
              {previewTrip.inbound.origin}→{previewTrip.inbound.destination}{" "}
              {formatShortDay(previewTrip.inbound.departureTime)}{" "}
              {formatTimeHHMM(previewTrip.inbound.departureTime)} ({previewTrip.inboundCarrierCode})
            </div>
            <div className="text-slate-600 tabular-nums dark:text-slate-300">
              <strong>{formatMoney(previewTrip.totalPrice, previewTrip.currency)}</strong> ·{" "}
              {previewTrip.leaveDays} leave day{previewTrip.leaveDays === 1 ? "" : "s"} ·{" "}
              {previewTrip.nights} nights · {previewTrip.usableDestDays.toFixed(1)} usable days ·{" "}
              Timing {Math.round(previewTrip.timingScore)}/100
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {previewTrip.bookingLinks.map((lnk, idx) => (
              <a
                key={`${lnk.label}-${idx}`}
                href={lnk.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-white ${
                  idx === 0 ? "bg-[#073590] hover:bg-[#0a45bd]" : "bg-emerald-700 hover:bg-emerald-800"
                }`}
              >
                {lnk.label}
                <ExternalLink className="h-3 w-3" />
              </a>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-slate-100/70 px-3 py-2 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
          Select a valid outbound date and a return date after it to preview leave days &amp; booking links.
        </div>
      )}
    </div>
  );
}
