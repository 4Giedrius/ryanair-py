import { ArrowDownRight, ArrowUpRight, ExternalLink, Star, Trash2 } from "lucide-react";
import { formatShortDay, formatTimeHHMM } from "../engine/datetime";
import { countryCodeToFlag, formatMoney, getAirlineGroup } from "../engine/scoring";
import { matchWatchedWithLive } from "../engine/watch";
import type { ScoredTrip, WatchedTrip } from "../engine/types";

interface WatchedViewProps {
  watched: WatchedTrip[];
  liveTrips: ScoredTrip[];
  onRemove: (id: string) => void;
}

export function WatchedView({ watched, liveTrips, onRemove }: WatchedViewProps) {
  if (watched.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <Star className="mx-auto mb-3 h-8 w-8 text-amber-400" />
        <p className="text-base font-bold text-slate-800 dark:text-slate-100">
          No watched trips yet
        </p>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Click the star icon on any flight card to save it here (stored locally in your browser) and track price drops on your next visit.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {watched.map((w) => {
        const { liveTrip, delta } = matchWatchedWithLive(w, liveTrips);
        const outG = getAirlineGroup(w.outCarrier, w.outCarrierName);
        const isMixed = w.outCarrier !== w.inCarrier;
        const currentPrice = liveTrip ? liveTrip.totalPrice : null;

        return (
          <div
            key={w.id}
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg">{countryCodeToFlag(w.countryCode)}</span>
                <span className="text-base font-bold text-slate-900 dark:text-white">
                  {w.metroName}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    isMixed
                      ? "border-violet-200 bg-violet-100 text-violet-800 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200"
                      : outG.badgeClass
                  }`}
                >
                  {isMixed ? `${w.outCarrier} + ${w.inCarrier}` : outG.label}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {w.leaveDays} leave day{w.leaveDays === 1 ? "" : "s"}
                </span>
              </div>
              <div className="text-xs text-slate-600 tabular-nums dark:text-slate-300">
                OUT: <strong>{w.outOrigin}→{w.outDest}</strong> {formatShortDay(w.outDepTime)}{" "}
                {formatTimeHHMM(w.outDepTime)}→{formatTimeHHMM(w.outArrTime)}
                {"  ·  "}
                IN: <strong>{w.inOrigin}→{w.inDest}</strong> {formatShortDay(w.inDepTime)}{" "}
                {formatTimeHHMM(w.inDepTime)}→{formatTimeHHMM(w.inArrTime)}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right tabular-nums">
                <div className="text-xs text-slate-400">
                  Saved: {formatMoney(w.savedPrice, w.currency)}
                </div>
                {currentPrice !== null ? (
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white">
                      {formatMoney(currentPrice, w.currency)}
                    </span>
                    {delta !== null && delta < -0.5 && (
                      <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <ArrowDownRight className="h-3 w-3" />
                        {formatMoney(Math.abs(delta), w.currency)} cheaper
                      </span>
                    )}
                    {delta !== null && delta > 0.5 && (
                      <span className="inline-flex items-center rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                        <ArrowUpRight className="h-3 w-3" />+{formatMoney(delta, w.currency)}
                      </span>
                    )}
                    {delta !== null && Math.abs(delta) <= 0.5 && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        Same
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Not in current scan</div>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {(liveTrip?.bookingLinks || w.bookingLinks).map((lnk, idx) => (
                  <a
                    key={`${lnk.label}-${idx}`}
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold text-white ${
                      idx === 0 ? "bg-[#073590] hover:bg-[#0a45bd]" : "bg-emerald-700 hover:bg-emerald-800"
                    }`}
                  >
                    {lnk.label.replace("Book on ", "")}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ))}
                <button
                  type="button"
                  onClick={() => onRemove(w.id)}
                  className="rounded-xl border border-slate-200 p-2 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:hover:bg-rose-950/40"
                  title="Remove watched trip"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
