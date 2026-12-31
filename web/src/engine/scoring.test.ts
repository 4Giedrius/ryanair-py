import { describe, expect, it } from "vitest";
import {
  diffDaysIso,
  diffHoursWallDateTime,
  iterMonthsInRange,
  weekdayMon0,
} from "./datetime";
import { computeEasterSunday, findHolidayOpportunities } from "./holidays";
import {
  buildBookingUrls,
  buildTripsFromMatrix,
  calculateLeaveDays,
  calculateTimingMetrics,
  parseParamsFromQuery,
  scoreTrip,
  serializeParamsToQuery,
} from "./scoring";
import type { DailyFare, FareMatrix, RouteInfo, SearchFilterParams } from "./types";

describe("wall-clock datetime helpers", () => {
  it("parses weekdays and diffs independent of browser timezone", () => {
    expect(weekdayMon0("2027-02-05")).toBe(4); // Friday
    expect(weekdayMon0("2027-02-07")).toBe(6); // Sunday
    expect(weekdayMon0("2027-02-08")).toBe(0); // Monday
    expect(diffDaysIso("2027-02-05", "2027-02-08")).toBe(3);
    expect(diffHoursWallDateTime("2027-02-05T20:45:00", "2027-02-06T08:45:00")).toBe(12);
    expect(iterMonthsInRange("2026-11-15", "2027-02-03")).toEqual([
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
      "2027-02-01",
    ]);
  });

  it("computes Easter Sunday accurately", () => {
    expect(computeEasterSunday(2025)).toBe("2025-04-20");
    expect(computeEasterSunday(2026)).toBe("2026-04-05");
    expect(computeEasterSunday(2027)).toBe("2027-03-28");
  });
});

describe("leave days and timing calculation", () => {
  it("counts 0 leave days for Friday evening to Sunday return", () => {
    const res = calculateLeaveDays(
      "2027-02-05T20:45:00",
      "2027-02-07T19:10:00",
      {}
    );
    expect(res.leaveDays).toBe(0);
    expect(res.dayBreakdown.map((d) => d.kind)).toEqual([
      "free_departure",
      "weekend",
      "weekend",
    ]);
  });

  it("uses home arrival time for Monday morning boundary", () => {
    const late = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-08T10:45:00", {});
    expect(late.leaveDays).toBe(1);
    expect(late.dayBreakdown[3].kind).toBe("leave");

    const early = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-08T08:45:00", {});
    expect(early.leaveDays).toBe(0);
    expect(early.dayBreakdown[3].kind).toBe("free_arrival");
  });

  it("excludes public holidays properly", () => {
    const res = calculateLeaveDays(
      "2027-03-11T08:00:00",
      "2027-03-14T21:00:00",
      { "2027-03-11": "Restoration Day" }
    );
    expect(res.leaveDays).toBe(1);
    expect(res.publicHolidaysUsed).toEqual(["Restoration Day"]);
    expect(res.dayBreakdown.map((d) => d.kind)).toEqual([
      "holiday",
      "leave",
      "weekend",
      "weekend",
    ]);
  });

  it("penalizes red-eyes vs good weekend flight times", () => {
    const goodOut: DailyFare = {
      origin: "VNO", destination: "BGY", day: "2027-02-05",
      departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00",
      price: 25, currency: "EUR",
    };
    const goodIn: DailyFare = {
      origin: "BGY", destination: "VNO", day: "2027-02-07",
      departureTime: "2027-02-07T17:00:00", arrivalTime: "2027-02-07T20:30:00",
      price: 30, currency: "EUR",
    };
    const badOut: DailyFare = { ...goodOut, departureTime: "2027-02-05T05:30:00", arrivalTime: "2027-02-05T07:00:00" };
    const badIn: DailyFare = { ...goodIn, departureTime: "2027-02-07T06:00:00", arrivalTime: "2027-02-07T09:30:00" };

    const g = calculateTimingMetrics(goodOut, goodIn, 2);
    const b = calculateTimingMetrics(badOut, badIn, 2);
    expect(g.usableDestHours).toBeCloseTo(21.42, 1);
    expect(g.timingScore).toBeGreaterThan(b.timingScore);
  });
});

describe("holiday opportunities", () => {
  it("builds proper before-holiday windows for Mon/Tue/Thu/Fri", () => {
    const opps = findHolidayOpportunities("2026-12-28", "2027-04-15", {
      "2027-01-01": "New Year's Day",
      "2027-02-16": "Independence Day",
      "2027-03-11": "Restoration Day",
      "2027-03-29": "Easter Monday",
    });

    expect(opps.some((o) => o.startDate === "2027-03-26" && o.endDate === "2027-03-29" && o.leaveDays === 0)).toBe(true);
    expect(opps.some((o) => o.startDate === "2027-02-12" && o.endDate === "2027-02-16" && o.leaveDays === 1)).toBe(true);
    expect(opps.some((o) => o.startDate === "2027-03-11" && o.endDate === "2027-03-14" && o.leaveDays === 1)).toBe(true);
    expect(opps.some((o) => o.startDate === "2026-12-31" && o.endDate === "2027-01-03" && o.leaveDays === 0)).toBe(true);
  });
});

describe("matrix pairing, open-jaw, URLs, and query sync", () => {
  const bgyRoute: RouteInfo = {
    origin: "VNO", destination: "BGY", destinationName: "Milan Bergamo",
    cityName: "Bergamo", countryCode: "IT", countryName: "Italy",
    latitude: 45.67, longitude: 9.7, schengen: true,
  };
  const matrix: FareMatrix = {
    routesByOrigin: { VNO: [bgyRoute], KUN: [{ ...bgyRoute, origin: "KUN" }] },
    routeMeta: { BGY: bgyRoute },
    outboundByDest: {
      BGY: [
        { origin: "VNO", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00", price: 22, currency: "EUR" },
        { origin: "KUN", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T10:00:00", arrivalTime: "2027-02-05T11:35:00", price: 55, currency: "EUR" },
      ],
    },
    inboundByDest: {
      BGY: [
        { origin: "BGY", destination: "VNO", day: "2027-02-08", departureTime: "2027-02-08T09:00:00", arrivalTime: "2027-02-08T12:30:00", price: 60, currency: "EUR" },
        { origin: "BGY", destination: "KUN", day: "2027-02-07", departureTime: "2027-02-07T17:00:00", arrivalTime: "2027-02-07T20:30:00", price: 18, currency: "EUR" },
      ],
    },
    fetchedAt: Date.now(),
    failedRoutes: [],
  };

  const baseParams: SearchFilterParams = {
    origins: ["VNO", "KUN"],
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    minNights: 2,
    maxNights: 5,
    allowOpenJaw: true,
    holidayCountry: "LT",
    currency: "EUR",
    preset: "all",
    includedDestinations: [],
    excludedDestinations: [],
    maxPrice: 200,
    maxLeaveDays: null,
    avoidRedeye: false,
    outboundWeekdays: [],
    inboundWeekdays: [],
    freeDepartureAfter: "17:00",
    freeArrivalBefore: "09:00",
    weightsPreset: "balanced",
    sortBy: "overall",
    viewMode: "all",
    activeWindow: null,
  };

  it("pairs open-jaw combinations and builds two one-way Ryanair links", () => {
    const { allTrips } = buildTripsFromMatrix(matrix, baseParams, {});
    expect(allTrips).toHaveLength(4);
    expect(allTrips[0].isOpenJaw).toBe(true);
    expect(allTrips[0].totalPrice).toBe(40);
    expect(allTrips[0].leaveDays).toBe(0);
    expect(allTrips[0].bookingUrls).toHaveLength(2);
    expect(allTrips[0].bookingUrls[0]).toContain("isReturn=false");

    const rtUrls = buildBookingUrls(matrix.outboundByDest.BGY[0], matrix.inboundByDest.BGY[0]);
    expect(rtUrls).toHaveLength(1);
    expect(rtUrls[0]).toContain("isReturn=true");
  });

  it("scores cheap 0-leave trips above expensive multi-leave trips", () => {
    const good = scoreTrip(matrix.outboundByDest.BGY[0], matrix.inboundByDest.BGY[1], bgyRoute, {});
    const worse = scoreTrip(matrix.outboundByDest.BGY[1], matrix.inboundByDest.BGY[0], bgyRoute, {});
    expect(good.overallScore).toBeGreaterThan(worse.overallScore);
  });

  it("round-trips query parameters cleanly", () => {
    const q = serializeParamsToQuery({ ...baseParams, maxPrice: 120, maxLeaveDays: 1, preset: "warm" });
    const parsed = parseParamsFromQuery(`?${q}`, baseParams);
    expect(parsed.maxPrice).toBe(120);
    expect(parsed.maxLeaveDays).toBe(1);
    expect(parsed.preset).toBe("warm");
    expect(parsed.origins).toEqual(["VNO", "KUN"]);
  });
});
