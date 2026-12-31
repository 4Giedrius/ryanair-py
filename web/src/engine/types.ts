export interface AirportOption {
  code: string;
  name: string;
  cityName: string;
  countryCode: string;
  countryName: string;
  region?: string;
}

export interface RouteInfo {
  origin: string;
  destination: string;
  destinationName: string;
  cityName: string;
  countryCode: string;
  countryName: string;
  latitude: number | null;
  longitude: number | null;
  schengen: boolean | null;
}

export interface DailyFare {
  origin: string;
  destination: string;
  day: string; // YYYY-MM-DD
  departureTime: string; // YYYY-MM-DDTHH:MM:SS (origin local wall-clock)
  arrivalTime: string; // YYYY-MM-DDTHH:MM:SS (dest local wall-clock)
  price: number;
  currency: string;
}

export type DayKind =
  | "weekend"
  | "holiday"
  | "leave"
  | "free_departure"
  | "free_arrival";

export interface DayBreakdown {
  day: string; // YYYY-MM-DD
  kind: DayKind;
  holidayName?: string;
}

export interface ScoredTrip {
  id: string;
  outbound: DailyFare;
  inbound: DailyFare;
  destinationName: string;
  cityName: string;
  countryCode: string;
  countryName: string;
  isOpenJaw: boolean;
  totalPrice: number;
  currency: string;
  nights: number;
  totalAwayHours: number;
  destinationHours: number;
  usableDestHours: number;
  usableDestDays: number;
  leaveDays: number;
  publicHolidaysUsed: string[];
  dayBreakdown: DayBreakdown[];
  efficiencyRatio: number; // Infinity when leaveDays === 0 && usableDestDays > 0
  pricePerUsableDay: number;
  priceScore: number;
  leaveScore: number;
  timingScore: number;
  overallScore: number;
  bookingUrls: string[];
}

export interface HolidayOpportunity {
  id: string;
  name: string;
  holidays: Array<{ date: string; name: string }>;
  startDate: string;
  endDate: string;
  nights: number;
  totalDays: number;
  leaveDays: number;
  efficiencyRatio: number;
  note: string;
}

export interface FareMatrix {
  routesByOrigin: Record<string, RouteInfo[]>;
  routeMeta: Record<string, RouteInfo>;
  outboundByDest: Record<string, DailyFare[]>;
  inboundByDest: Record<string, DailyFare[]>;
  fetchedAt: number;
  failedRoutes: string[];
}

export type DestinationPreset = "all" | "warm" | "islands" | "cities";
export type WeightsPreset = "balanced" | "budget" | "leave" | "timing";
export type SortBy = "overall" | "leave" | "price" | "value" | "timing" | "date";
export type ViewMode = "best_per_dest" | "all";

export interface SearchFilterParams {
  origins: string[];
  startDate: string;
  endDate: string;
  minNights: number;
  maxNights: number;
  allowOpenJaw: boolean;
  holidayCountry: string;
  currency: string;
  preset: DestinationPreset;
  includedDestinations: string[];
  excludedDestinations: string[];
  maxPrice: number | null;
  maxLeaveDays: number | null;
  avoidRedeye: boolean;
  outboundWeekdays: number[]; // 0=Mon..6=Sun (empty = all)
  inboundWeekdays: number[]; // 0=Mon..6=Sun (empty = all)
  freeDepartureAfter: string | null; // "17:00" or null
  freeArrivalBefore: string | null; // "09:00" or null
  weightsPreset: WeightsPreset;
  sortBy: SortBy;
  viewMode: ViewMode;
  activeWindow: { startDate: string; endDate: string } | null;
}
