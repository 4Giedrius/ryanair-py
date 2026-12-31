import { CalendarHeart, X } from "lucide-react";
import { formatShortDay } from "../engine/datetime";
import type { HolidayOpportunity } from "../engine/types";

interface HolidayBannerProps {
  opportunities: HolidayOpportunity[];
  activeWindow: { startDate: string; endDate: string } | null;
  countryFlag: string;
  onSelect: (window: { startDate: string; endDate: string } | null) => void;
}

export function HolidayBanner({
  opportunities,
  activeWindow,
  countryFlag,
  onSelect,
}: HolidayBannerProps) {
  if (opportunities.length === 0) return null;

  return (
    <div className="mb-5 rounded-2xl border border-emerald-200/80 bg-gradient-to-r from-emerald-50/90 via-teal-50/70 to-sky-50/80 p-3.5 shadow-sm dark:border-emerald-900/60 dark:from-emerald-950/40 dark:via-teal-950/30 dark:to-sky-950/30">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-emerald-900 uppercase dark:text-emerald-300">
          <CalendarHeart className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          Smart Holiday Long Weekends ({countryFlag})
        </div>
        {activeWindow && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-3 w-3" />
            Clear date filter
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {opportunities.slice(0, 6).map((opp) => {
          const isSelected =
            activeWindow?.startDate === opp.startDate &&
            activeWindow?.endDate === opp.endDate;
          return (
            <button
              key={opp.id}
              type="button"
              onClick={() =>
                onSelect(
                  isSelected ? null : { startDate: opp.startDate, endDate: opp.endDate }
                )
              }
              className={`group flex flex-col rounded-xl border px-3 py-2 text-left transition ${
                isSelected
                  ? "border-emerald-600 bg-emerald-600 text-white shadow-md"
                  : "border-emerald-200 bg-white/90 text-slate-800 hover:border-emerald-400 hover:bg-white dark:border-emerald-800/70 dark:bg-slate-900/70 dark:text-slate-100 dark:hover:bg-slate-900"
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                <span>
                  {countryFlag} {opp.name}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : opp.leaveDays === 0
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200"
                        : "bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200"
                  }`}
                >
                  {opp.totalDays}d / {opp.leaveDays} leave
                </span>
              </div>
              <div
                className={`mt-0.5 text-[11px] ${
                  isSelected ? "text-emerald-100" : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {formatShortDay(opp.startDate)} → {formatShortDay(opp.endDate)} ·{" "}
                {opp.note}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
