import { describe, expect, it } from "vitest";
import {
  diffDaysIso,
  diffHoursWallDateTime,
  iterMonthsInRange,
  weekdayMon0,
} from "./datetime";
import { computeEasterSunday, findHolidayOpportunities } from "./holidays";
import { parseKiwiResponse } from "./kiwiApi";
import {
  buildBookingLinks,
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
    expect(weekdayMon0("2027-02-05")).toBe(4);
    expect(weekdayMon0("2027-02-07")).toBe(6);
    expect(weekdayMon0("2027-02-08")).toBe(0);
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
    const res = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-07T19:10:00", {});
    expect(res.leaveDays).toBe(0);
    expect(res.dayBreakdown.map((d) => d.kind)).toEqual(["free_departure", "weekend", "weekend"]);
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
    const res = calculateLeaveDays("2027-03-11T08:00:00", "2027-03-14T21:00:00", {
      "2027-03-11": "Restoration Day",
    });
    expect(res.leaveDays).toBe(1);
    expect(res.publicHolidaysUsed).toEqual(["Restoration Day"]);
    expect(res.dayBreakdown.map((d) => d.kind)).toEqual(["holiday", "leave", "weekend", "weekend"]);
  });

  it("penalizes red-eyes vs good weekend flight times", () => {
    const goodOut: DailyFare = {
      origin: "VNO", destination: "BGY", day: "2027-02-05",
      departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00",
      price: 25, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair",
    };
    const goodIn: DailyFare = {
      origin: "BGY", destination: "VNO", day: "2027-02-07",
      departureTime: "2027-02-07T17:00:00", arrivalTime: "2027-02-07T20:30:00",
      price: 30, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair",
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

describe("matrix pairing, open-jaw, multi-airline, URLs, and query sync", () => {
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
        { origin: "VNO", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00", price: 22, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
        { origin: "KUN", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T10:00:00", arrivalTime: "2027-02-05T11:35:00", price: 55, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
      ],
    },
    inboundByDest: {
      BGY: [
        { origin: "BGY", destination: "VNO", day: "2027-02-08", departureTime: "2027-02-08T09:00:00", arrivalTime: "2027-02-08T12:30:00", price: 60, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
        { origin: "BGY", destination: "KUN", day: "2027-02-07", departureTime: "2027-02-07T17:00:00", arrivalTime: "2027-02-07T20:30:00", price: 18, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
      ],
    },
    providerTrips: [],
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
    includeOtherAirlines: true,
    selectedAirlines: [],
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

  it("parses Kiwi multi-airline trips, merges, deduplicates, and filters by airline", () => {
    const parsed = parseKiwiResponse(
      {
        data: {
          returnItineraries: {
            __typename: "Itineraries",
            itineraries: [
              {
                price: { amount: "67" },
                bookingOptions: { edges: [{ node: { bookingUrl: "/en/booking/?t=w6" } }] },
                outbound: {
                  sectorSegments: [{
                    segment: {
                      code: "1913",
                      carrier: { code: "W6", name: "Wizz Air" },
                      source: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-05T19:00:00" },
                      destination: {
                        station: { code: "BCN", name: "Barcelona", city: { name: "Barcelona", country: { code: "ES", name: "Spain" } } },
                        localTime: "2027-02-05T21:35:00",
                      },
                    },
                  }],
                },
                inbound: {
                  sectorSegments: [{
                    segment: {
                      code: "1914",
                      carrier: { code: "W6", name: "Wizz Air" },
                      source: { station: { code: "BCN", name: "Barcelona" }, localTime: "2027-02-07T18:00:00" },
                      destination: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-07T22:25:00" },
                    },
                  }],
                },
              },
              {
                price: { amount: "152" },
                bookingOptions: { edges: [{ node: { bookingUrl: "/en/booking/?t=mix" } }] },
                outbound: {
                  sectorSegments: [{
                    segment: {
                      code: "961",
                      carrier: { code: "BT", name: "airBaltic" },
                      source: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-05T19:00:00" },
                      destination: {
                        station: { code: "AMS", name: "Amsterdam", city: { name: "Amsterdam", country: { code: "NL", name: "Netherlands" } } },
                        localTime: "2027-02-05T20:30:00",
                      },
                    },
                  }],
                },
                inbound: {
                  sectorSegments: [{
                    segment: {
                      code: "2212",
                      carrier: { code: "W6", name: "Wizz Air" },
                      source: { station: { code: "AMS", name: "Amsterdam" }, localTime: "2027-02-07T18:00:00" },
                      destination: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-07T21:25:00" },
                    },
                  }],
                },
              },
            ],
          },
        },
      },
      "EUR"
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0].outbound.price).toBeNull();
    const dupWizz = { ...parsed[0], totalPrice: 75 };
    const mergedMatrix: FareMatrix = { ...matrix, providerTrips: [dupWizz, parsed[0], parsed[1]] };

    const allRes = buildTripsFromMatrix(mergedMatrix, baseParams, {});
    expect(allRes.airlineCounts.ryanair.count).toBe(4);
    expect(allRes.airlineCounts.wizz.count).toBe(1); // deduplicated!
    expect(allRes.airlineCounts.mixed.count).toBe(1);

    const wizzOnly = buildTripsFromMatrix(mergedMatrix, { ...baseParams, selectedAirlines: ["wizz"] }, {});
    expect(wizzOnly.allTrips).toHaveLength(1);
    expect(wizzOnly.allTrips[0].totalPrice).toBe(67);
    expect(wizzOnly.allTrips[0].bookingLinks).toHaveLength(1);
    expect(wizzOnly.allTrips[0].bookingLinks[0].label).toBe("Book on Wizz Air");
    expect(wizzOnly.allTrips[0].bookingLinks[0].url).toContain("wizzair.com");
    expect(wizzOnly.allTrips[0].bookingLinks.every((l) => !l.url.includes("kiwi.com"))).toBe(true);

    const mixedOnly = buildTripsFromMatrix(mergedMatrix, { ...baseParams, selectedAirlines: ["mixed"] }, {});
    expect(mixedOnly.allTrips).toHaveLength(1);
    expect(mixedOnly.allTrips[0].isMixedAirline).toBe(true);
    expect(mixedOnly.allTrips[0].bookingLinks).toHaveLength(2);
    expect(mixedOnly.allTrips[0].bookingLinks[0].label).toBe("Book Out (airBaltic)");
    expect(mixedOnly.allTrips[0].bookingLinks[1].label).toBe("Book Back (Wizz Air)");
    expect(mixedOnly.allTrips[0].bookingLinks.every((l) => !l.url.includes("kiwi.com"))).toBe(true);

    const btLinks = buildBookingLinks(
      { ...parsed[1].outbound },
      { ...parsed[1].inbound, carrierCode: "BT", carrierName: "airBaltic" },
      "/en/booking/?t=bt"
    );
    expect(btLinks).toHaveLength(1);
    expect(btLinks[0].label).toBe("Book on airBaltic");
    const dyLinks = buildBookingLinks(
      { ...parsed[0].outbound, carrierCode: "DY", carrierName: "Norwegian" },
      { ...parsed[0].inbound, carrierCode: "D8", carrierName: "Norwegian" }
    );
    expect(dyLinks[0].label).toBe("Book on Norwegian");
    const ejLinks = buildBookingLinks(
      { ...parsed[0].outbound, origin: "LTN", carrierCode: "U2", carrierName: "easyJet" },
      { ...parsed[0].inbound, destination: "LTN", carrierCode: "U2", carrierName: "easyJet" }
    );
    expect(ejLinks[0].label).toBe("Book on easyJet");
    const skLinks = buildBookingLinks(
      { ...parsed[0].outbound, carrierCode: "SK", carrierName: "SAS" },
      { ...parsed[0].inbound, carrierCode: "SK", carrierName: "SAS" },
      "/en/booking/?t=sk"
    );
    expect(skLinks).toHaveLength(1);
    expect(skLinks[0].label).toBe("Google Flights");
    expect(skLinks[0].kind).toBe("google");
    expect(skLinks[0].url).toContain("google.com/travel/flights");
    expect(skLinks[0].url).not.toContain("kiwi.com");
  });

  it("scores cheap 0-leave trips above expensive multi-leave trips", () => {
    const good = scoreTrip(matrix.outboundByDest.BGY[0], matrix.inboundByDest.BGY[1], bgyRoute, {});
    const worse = scoreTrip(matrix.outboundByDest.BGY[1], matrix.inboundByDest.BGY[0], bgyRoute, {});
    expect(good.overallScore).toBeGreaterThan(worse.overallScore);
  });

  it("round-trips query parameters including airline settings", () => {
    const q = serializeParamsToQuery({
      ...baseParams,
      maxPrice: 120,
      maxLeaveDays: 1,
      preset: "warm",
      includeOtherAirlines: false,
      selectedAirlines: ["wizz", "airbaltic"],
    });
    const parsed = parseParamsFromQuery(`?${q}`, baseParams);
    expect(parsed.maxPrice).toBe(120);
    expect(parsed.maxLeaveDays).toBe(1);
    expect(parsed.preset).toBe("warm");
    expect(parsed.includeOtherAirlines).toBe(false);
    expect(parsed.selectedAirlines).toEqual(["wizz", "airbaltic"]);
    expect(parsed.origins).toEqual(["VNO", "KUN"]);
  });
});
