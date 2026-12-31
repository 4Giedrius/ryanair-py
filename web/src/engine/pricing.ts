import { diffDaysIso } from "./datetime";
import type { PriceRating } from "./types";

const HISTORY_KEY = "fs_price_hist_v1";
const MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 2500;

export interface PriceHistoryEntry {
  m: string; // metroKey
  d: string; // YYYY-MM-DD outbound day
  c: string; // currency
  p: number; // total price
  t: number; // observed timestamp ms
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function ratePrice(price: number, comparablePrices: number[]): PriceRating {
  const vals = comparablePrices
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  if (vals.length < 6) {
    const median = vals.length > 0 ? Math.round(percentile(vals, 0.5) * 100) / 100 : null;
    return {
      verdict: "unknown",
      cheaperThan: 0,
      deltaPct: 0,
      median,
      sampleCount: vals.length,
      min: vals.length > 0 ? vals[0] : null,
      p25: vals.length > 0 ? Math.round(percentile(vals, 0.25) * 100) / 100 : null,
      p75: vals.length > 0 ? Math.round(percentile(vals, 0.75) * 100) / 100 : null,
    };
  }

  const median = percentile(vals, 0.5);
  const p25 = percentile(vals, 0.25);
  const p75 = percentile(vals, 0.75);
  const cheaperCount = vals.filter((v) => v > price).length;
  const cheaperThan = Math.round((100 * cheaperCount) / vals.length);
  const deltaPct = median > 0 ? Math.round(((price - median) / median) * 100) : 0;

  let verdict: PriceRating["verdict"];
  if (cheaperThan >= 80) verdict = "great";
  else if (cheaperThan >= 55) verdict = "good";
  else if (price > p75) verdict = "expensive";
  else verdict = "typical";

  return {
    verdict,
    cheaperThan,
    deltaPct,
    median: Math.round(median * 100) / 100,
    sampleCount: vals.length,
    min: vals[0],
    p25: Math.round(p25 * 100) / 100,
    p75: Math.round(p75 * 100) / 100,
  };
}

export function loadPriceHistory(): PriceHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PriceHistoryEntry[];
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - MAX_AGE_MS;
    return parsed.filter((e) => e && e.t >= cutoff && e.p > 0);
  } catch {
    return [];
  }
}

export function recordRoutePrices(
  samples: Array<{ metroKey: string; day: string; currency: string; price: number }>
): void {
  if (samples.length === 0) return;
  try {
    const now = Date.now();
    const existing = loadPriceHistory();
    const bucket = new Map<string, PriceHistoryEntry>();
    for (const e of existing) {
      bucket.set(`${e.c}|${e.m}|${e.d}`, e);
    }
    for (const s of samples) {
      if (!Number.isFinite(s.price) || s.price <= 0) continue;
      const k = `${s.currency.toUpperCase()}|${s.metroKey}|${s.day}`;
      const prev = bucket.get(k);
      // Keep the cheapest price seen today, or refresh older day entries
      if (!prev || s.price < prev.p || now - prev.t > 12 * 3600_000) {
        bucket.set(k, {
          m: s.metroKey,
          d: s.day,
          c: s.currency.toUpperCase(),
          p: Math.round(s.price * 100) / 100,
          t: now,
        });
      }
    }
    const merged = Array.from(bucket.values())
      .sort((a, b) => b.t - a.t)
      .slice(0, MAX_ENTRIES);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
}

export function getHistoricalPrices(
  history: PriceHistoryEntry[],
  metroKey: string,
  dayIso: string,
  currency: string
): number[] {
  const cur = currency.toUpperCase();
  const out: number[] = [];
  for (const e of history) {
    if (e.c !== cur || e.m !== metroKey) continue;
    if (Math.abs(diffDaysIso(e.d, dayIso)) <= 30) {
      out.push(e.p);
    }
  }
  return out;
}

export function verdictBadgeStyle(verdict: PriceRating["verdict"]): {
  label: string;
  className: string;
} {
  switch (verdict) {
    case "great":
      return {
        label: "Great deal",
        className:
          "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
      };
    case "good":
      return {
        label: "Good price",
        className:
          "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
      };
    case "expensive":
      return {
        label: "Above typical",
        className:
          "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
      };
    case "typical":
      return {
        label: "Typical",
        className:
          "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
      };
    default:
      return { label: "", className: "" };
  }
}
