import {
  addDaysIso,
  diffDaysIso,
  formatWallDate,
  parseWallDate,
  weekdayMon0,
} from "./datetime";
import type { HolidayOpportunity } from "./types";

const HOLIDAY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const HOLIDAY_COUNTRIES: Array<{ code: string; name: string; flag: string }> = [
  { code: "LT", name: "Lithuania", flag: "🇱🇹" },
  { code: "LV", name: "Latvia", flag: "🇱🇻" },
  { code: "EE", name: "Estonia", flag: "🇪🇪" },
  { code: "PL", name: "Poland", flag: "🇵🇱" },
  { code: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { code: "IE", name: "Ireland", flag: "🇮🇪" },
  { code: "DE", name: "Germany", flag: "🇩🇪" },
  { code: "FR", name: "France", flag: "🇫🇷" },
  { code: "ES", name: "Spain", flag: "🇪🇸" },
  { code: "IT", name: "Italy", flag: "🇮🇹" },
  { code: "PT", name: "Portugal", flag: "🇵🇹" },
  { code: "NL", name: "Netherlands", flag: "🇳🇱" },
  { code: "BE", name: "Belgium", flag: "🇧🇪" },
  { code: "AT", name: "Austria", flag: "🇦🇹" },
  { code: "CH", name: "Switzerland", flag: "🇨🇭" },
  { code: "SE", name: "Sweden", flag: "🇸🇪" },
  { code: "NO", name: "Norway", flag: "🇳🇴" },
  { code: "DK", name: "Denmark", flag: "🇩🇰" },
  { code: "FI", name: "Finland", flag: "🇫🇮" },
  { code: "CZ", name: "Czechia", flag: "🇨🇿" },
  { code: "SK", name: "Slovakia", flag: "🇸🇰" },
  { code: "HU", name: "Hungary", flag: "🇭🇺" },
  { code: "RO", name: "Romania", flag: "🇷🇴" },
  { code: "BG", name: "Bulgaria", flag: "🇧🇬" },
  { code: "GR", name: "Greece", flag: "🇬🇷" },
  { code: "HR", name: "Croatia", flag: "🇭🇷" },
  { code: "MT", name: "Malta", flag: "🇲🇹" },
  { code: "CY", name: "Cyprus", flag: "🇨🇾" },
];

/** Anonymous Gregorian Computus algorithm for Easter Sunday (YYYY-MM-DD). */
export function computeEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return formatWallDate({ year, month, day });
}

/** Algorithmic offline fallback holidays for common countries if Nager.Date is unreachable. */
export function getFallbackHolidays(
  countryCode: string,
  year: number
): Record<string, string> {
  const cc = countryCode.toUpperCase();
  const easter = computeEasterSunday(year);
  const goodFriday = addDaysIso(easter, -2);
  const easterMonday = addDaysIso(easter, 1);
  const y = String(year);

  const map: Record<string, string> = {
    [`${y}-01-01`]: "New Year's Day",
    [`${y}-12-25`]: "Christmas Day",
    [`${y}-12-26`]: "St. Stephen's Day",
  };

  if (cc === "LT") {
    Object.assign(map, {
      [`${y}-02-16`]: "Independence Day",
      [`${y}-03-11`]: "Restoration of Independence",
      [easter]: "Easter Sunday",
      [easterMonday]: "Easter Monday",
      [`${y}-05-01`]: "Labour Day",
      [`${y}-06-24`]: "Midsummer Day",
      [`${y}-07-06`]: "Statehood Day",
      [`${y}-08-15`]: "Assumption Day",
      [`${y}-11-01`]: "All Saints' Day",
      [`${y}-11-02`]: "All Souls' Day",
      [`${y}-12-24`]: "Christmas Eve",
    });
  } else if (cc === "LV") {
    Object.assign(map, {
      [goodFriday]: "Good Friday",
      [easter]: "Easter Sunday",
      [easterMonday]: "Easter Monday",
      [`${y}-05-01`]: "Labour Day",
      [`${y}-05-04`]: "Restoration of Independence",
      [`${y}-06-23`]: "Midsummer Eve",
      [`${y}-06-24`]: "Midsummer Day",
      [`${y}-11-18`]: "Independence Day",
      [`${y}-12-24`]: "Christmas Eve",
    });
  } else if (cc === "PL") {
    Object.assign(map, {
      [`${y}-01-06`]: "Epiphany",
      [easter]: "Easter Sunday",
      [easterMonday]: "Easter Monday",
      [`${y}-05-01`]: "Labour Day",
      [`${y}-05-03`]: "Constitution Day",
      [addDaysIso(easter, 60)]: "Corpus Christi",
      [`${y}-08-15`]: "Assumption Day",
      [`${y}-11-01`]: "All Saints' Day",
      [`${y}-11-11`]: "Independence Day",
    });
  } else if (cc === "GB" || cc === "IE" || cc === "DE" || cc === "FR" || cc === "ES" || cc === "IT") {
    map[goodFriday] = "Good Friday";
    map[easterMonday] = "Easter Monday";
    if (cc !== "GB") {
      map[`${y}-05-01`] = "Labour Day";
    }
  }

  return map;
}

function readLocalCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: T };
    if (Date.now() - parsed.savedAt > HOLIDAY_CACHE_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeLocalCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchPublicHolidays(
  countryCode: string,
  startDate: string,
  endDate: string
): Promise<Record<string, string>> {
  const cc = countryCode.trim().toUpperCase();
  if (!cc) return {};

  const startYear = parseWallDate(startDate).year;
  const endYear = parseWallDate(endDate).year;
  const merged: Record<string, string> = {};

  const years: number[] = [];
  for (let y = startYear; y <= endYear; y++) years.push(y);

  await Promise.all(
    years.map(async (year) => {
      const cacheKey = `fs_holidays_v1_${cc}_${year}`;
      const cached = readLocalCache<Record<string, string>>(cacheKey);
      if (cached) {
        Object.assign(merged, cached);
        return;
      }
      try {
        const res = await fetch(
          `https://date.nager.at/api/v3/PublicHolidays/${year}/${cc}`
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = (await res.json()) as Array<{
          date: string;
          name: string;
          localName?: string;
        }>;
        const yearMap: Record<string, string> = {};
        for (const row of rows) {
          if (row.date) {
            yearMap[row.date] = row.name || row.localName || "Public Holiday";
          }
        }
        writeLocalCache(cacheKey, yearMap);
        Object.assign(merged, yearMap);
      } catch {
        Object.assign(merged, getFallbackHolidays(cc, year));
      }
    })
  );

  return merged;
}

function quickLeaveCount(
  startIso: string,
  endIso: string,
  startHour: number,
  holidayMap: Record<string, string>
): number {
  let count = 0;
  let cur = startIso;
  while (cur <= endIso) {
    const wd = weekdayMon0(cur);
    const isHoliday = Boolean(holidayMap[cur]);
    if (wd < 5 && !isHoliday) {
      if (cur === startIso && startHour >= 17) {
        // evening departure counts as free
      } else {
        count += 1;
      }
    }
    cur = addDaysIso(cur, 1);
  }
  return count;
}

/**
 * Identify optimal long-weekend windows for weekday public holidays in [startDate, endDate].
 * Mirrors Python's `find_holiday_opportunities()`.
 */
export function findHolidayOpportunities(
  startDate: string,
  endDate: string,
  holidayMap: Record<string, string>
): HolidayOpportunity[] {
  const weekdayHolidays = Object.entries(holidayMap)
    .filter(([d]) => d >= startDate && d <= endDate && weekdayMon0(d) < 5)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, name]) => ({ date, name }));

  if (weekdayHolidays.length === 0) return [];

  const clusters: Array<Array<{ date: string; name: string }>> = [];
  for (const item of weekdayHolidays) {
    const lastCluster = clusters[clusters.length - 1];
    if (
      lastCluster &&
      diffDaysIso(lastCluster[lastCluster.length - 1].date, item.date) <= 2
    ) {
      lastCluster.push(item);
    } else {
      clusters.push([item]);
    }
  }

  const seen = new Set<string>();
  const opportunities: HolidayOpportunity[] = [];

  for (const cluster of clusters) {
    const first = cluster[0].date;
    const last = cluster[cluster.length - 1].date;
    const uniqueNames = Array.from(new Set(cluster.map((h) => h.name)));
    const label = uniqueNames.join(" + ");

    const candidates: Array<{ start: string; end: string; note: string }> = [];
    if (cluster.length > 1) {
      const startWd = weekdayMon0(first);
      const winStart = addDaysIso(first, -startWd - 2);
      const endWd = weekdayMon0(last);
      const winEnd = addDaysIso(last, 6 - endWd);
      candidates.push({ start: winStart, end: winEnd, note: "Multi-holiday break" });
      if (startWd <= 2) {
        const friBefore = addDaysIso(first, -((startWd - 4 + 7) % 7 || 7));
        candidates.push({ start: friBefore, end: winEnd, note: "Fri eve → Sun" });
      }
    } else {
      const wd = weekdayMon0(first);
      if (wd === 0) {
        candidates.push({
          start: addDaysIso(first, -3),
          end: first,
          note: "3-day weekend (Fri eve → Mon)",
        });
        candidates.push({
          start: addDaysIso(first, -4),
          end: first,
          note: "4-day break (take Thu off)",
        });
      } else if (wd === 1) {
        candidates.push({
          start: addDaysIso(first, -4),
          end: first,
          note: "4-day weekend (bridge Mon)",
        });
      } else if (wd === 2) {
        candidates.push({
          start: addDaysIso(first, -5),
          end: first,
          note: "5-day break (take Mon–Tue)",
        });
      } else if (wd === 3) {
        candidates.push({
          start: first,
          end: addDaysIso(first, 3),
          note: "4-day weekend (bridge Fri)",
        });
      } else if (wd === 4) {
        candidates.push({
          start: addDaysIso(first, -1),
          end: addDaysIso(first, 2),
          note: "3-day weekend (Thu eve → Sun)",
        });
      }
    }

    for (const c of candidates) {
      if (c.start < startDate || c.end > endDate) continue;
      const key = `${c.start}_${c.end}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const depHour = c.note.includes("eve") || weekdayMon0(c.start) === 4 ? 18 : 10;
      const leaveDays = quickLeaveCount(c.start, c.end, depHour, holidayMap);
      const nights = diffDaysIso(c.start, c.end);
      const totalDays = nights + 1;
      const efficiencyRatio =
        leaveDays === 0 ? Infinity : Math.round((totalDays / leaveDays) * 100) / 100;

      opportunities.push({
        id: key,
        name: label,
        holidays: cluster,
        startDate: c.start,
        endDate: c.end,
        nights,
        totalDays,
        leaveDays,
        efficiencyRatio,
        note: c.note,
      });
    }
  }

  opportunities.sort((a, b) => {
    if (a.leaveDays !== b.leaveDays) return a.leaveDays - b.leaveDays;
    if (a.totalDays !== b.totalDays) return b.totalDays - a.totalDays;
    return a.startDate.localeCompare(b.startDate);
  });

  return opportunities;
}
