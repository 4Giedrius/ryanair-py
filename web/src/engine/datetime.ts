export interface WallDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface WallDateTime extends WallDate {
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
}

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function parseWallDate(iso: string): WallDate {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) {
    throw new Error(`Invalid date string: ${iso}`);
  }
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
  };
}

export function parseWallDateTime(iso: string): WallDateTime {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
    iso.trim()
  );
  if (!m) {
    throw new Error(`Invalid datetime string: ${iso}`);
  }
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: m[4] ? Number(m[4]) : 0,
    minute: m[5] ? Number(m[5]) : 0,
    second: m[6] ? Number(m[6]) : 0,
  };
}

/** Convert wall-clock date to UTC epoch ms strictly for timezone-free arithmetic. */
export function wallDateToUtcMs(d: WallDate): number {
  return Date.UTC(d.year, d.month - 1, d.day);
}

/** Convert wall-clock datetime to UTC epoch ms strictly for timezone-free arithmetic. */
export function wallDateTimeToUtcMs(dt: WallDateTime): number {
  return Date.UTC(dt.year, dt.month - 1, dt.day, dt.hour, dt.minute, dt.second);
}

export function formatWallDate(d: WallDate): string {
  return `${d.year}-${pad2(d.month)}-${pad2(d.day)}`;
}

export function formatWallDateTime(dt: WallDateTime): string {
  return `${formatWallDate(dt)}T${pad2(dt.hour)}:${pad2(dt.minute)}:${pad2(dt.second)}`;
}

export function utcMsToWallDate(ms: number): WallDate {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function utcMsToWallDateTime(ms: number): WallDateTime {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

export function addDaysIso(isoDate: string, days: number): string {
  return formatWallDate(
    utcMsToWallDate(wallDateToUtcMs(parseWallDate(isoDate)) + days * MS_PER_DAY)
  );
}

export function diffDaysIso(startIso: string, endIso: string): number {
  return Math.round(
    (wallDateToUtcMs(parseWallDate(endIso)) - wallDateToUtcMs(parseWallDate(startIso))) /
      MS_PER_DAY
  );
}

export function diffHoursWallDateTime(startIso: string, endIso: string): number {
  return (
    (wallDateTimeToUtcMs(parseWallDateTime(endIso)) -
      wallDateTimeToUtcMs(parseWallDateTime(startIso))) /
    MS_PER_HOUR
  );
}

export function addHoursWallDateTime(iso: string, hours: number): string {
  return formatWallDateTime(
    utcMsToWallDateTime(
      wallDateTimeToUtcMs(parseWallDateTime(iso)) + hours * MS_PER_HOUR
    )
  );
}

/** 0 = Monday .. 6 = Sunday (matches Python datetime.weekday()). */
export function weekdayMon0(isoDateOrDateTime: string): number {
  const d = parseWallDate(isoDateOrDateTime);
  const jsDay = new Date(wallDateToUtcMs(d)).getUTCDay(); // 0=Sun..6=Sat
  return (jsDay + 6) % 7;
}

export function timeMinutesFromDateTime(iso: string): number {
  const dt = parseWallDateTime(iso);
  return dt.hour * 60 + dt.minute;
}

export function parseTimeMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

export function formatTimeHHMM(iso: string): string {
  const dt = parseWallDateTime(iso);
  return `${pad2(dt.hour)}:${pad2(dt.minute)}`;
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function formatShortDay(isoDateOrDateTime: string): string {
  const d = parseWallDate(isoDateOrDateTime);
  const wd = WEEKDAY_SHORT[weekdayMon0(isoDateOrDateTime)];
  return `${wd} ${pad2(d.day)} ${MONTH_SHORT[d.month - 1]}`;
}

export function formatCompactDay(isoDateOrDateTime: string): string {
  const d = parseWallDate(isoDateOrDateTime);
  const wd = WEEKDAY_SHORT[weekdayMon0(isoDateOrDateTime)];
  return `${wd} ${d.day}`;
}

export function iterMonthsInRange(startIso: string, endIso: string): string[] {
  const s = parseWallDate(startIso);
  const e = parseWallDate(endIso);
  let y = s.year;
  let m = s.month;
  const result: string[] = [];
  while (y < e.year || (y === e.year && m <= e.month)) {
    result.push(`${y}-${pad2(m)}-01`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return result;
}

export function getTodayLocalIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}
