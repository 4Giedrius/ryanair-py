import { describe, expect, it } from "vitest";
import {
  diffDaysIso,
  diffHoursWallDateTime,
  iterMonthsInRange,
  weekdayMon0,
} from "./datetime";
import { computeEasterSunday, findHolidayOpportunities } from "./holidays";
import { parseKiwiOneWayResponse, parseKiwiResponse } from "./kiwiApi";
import { getMetroInfo } from "./metro";
import { ratePrice } from "./pricing";
import {
  buildBookingLinks,
  buildBookingUrls,
  buildTripsFromMatrix,
  calculateLeaveDays,
  calculateTimingMetrics,
  getOneDayDepartures,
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

describe("leave days, timing, and price ratings", () => {
  it("counts 0 leave days for Friday evening to Sunday return", () => {
    const res = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-07T19:10:00", {});
    expect(res.leaveDays).toBe(0);
    expect(res.dayBreakdown.map((d) => d.kind)).toEqual(["free_departure", "weekend", "weekend"]);
  });

  it("uses home arrival time for Monday morning boundary", () => {
    const late = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-08T10:45:00", {});
    expect(late.leaveDays).toBe(1);
    const early = calculateLeaveDays("2027-02-05T20:45:00", "2027-02-08T08:45:00", {});
    expect(early.leaveDays).toBe(0);
  });

  it("excludes public holidays properly", () => {
    const res = calculateLeaveDays("2027-03-11T08:00:00", "2027-03-14T21:00:00", {
      "2027-03-11": "Restoration Day",
    });
    expect(res.leaveDays).toBe(1);
    expect(res.publicHolidaysUsed).toEqual(["Restoration Day"]);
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

  it("computes percentile price verdicts accurately", () => {
    expect(ratePrice(50, [40, 50, 60]).verdict).toBe("unknown");
    const samples = [30, 40, 50, 60, 70, 80, 90, 100];
    expect(ratePrice(25, samples).verdict).toBe("great");
    expect(ratePrice(45, samples).verdict).toBe("good");
    expect(ratePrice(65, samples).verdict).toBe("typical");
    expect(ratePrice(95, samples).verdict).toBe("expensive");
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

describe("cross-airline + same-city metro pairing, day view, links, and query sync", () => {
  const bgyRoute: RouteInfo = {
    origin: "VNO", destination: "BGY", destinationName: "Milan Bergamo",
    cityName: "Bergamo", countryCode: "IT", countryName: "Italy",
    latitude: 45.67, longitude: 9.7, schengen: true,
  };
  const mxpRoute: RouteInfo = {
    origin: "VNO", destination: "MXP", destinationName: "Milan Malpensa",
    cityName: "Milan", countryCode: "IT", countryName: "Italy",
    latitude: 45.63, longitude: 8.72, schengen: true,
  };

  const baseParams: SearchFilterParams = {
    origins: ["VNO", "KUN"],
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    minNights: 2,
    maxNights: 5,
    allowOpenJaw: true,
    allowCrossAirline: true,
    allowMetroPairing: true,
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

  it("maps multi-airport metro areas consistently", () => {
    expect(getMetroInfo("BGY", "Bergamo").key).toBe("MILAN");
    expect(getMetroInfo("MXP", "Milan").key).toBe("MILAN");
    expect(getMetroInfo("STN", "London Stansted").key).toBe("LONDON");
    expect(getMetroInfo("LTN", "London Luton").key).toBe("LONDON");
  });

  it("pairs Ryanair VNO->BGY outbound with Wizz Air MXP->VNO inbound across Milan metro", () => {
    const owLegs = parseKiwiOneWayResponse(
      {
        data: {
          onewayItineraries: {
            __typename: "Itineraries",
            itineraries: [
              {
                price: { amount: "24" },
                sector: {
                  sectorSegments: [{
                    segment: {
                      code: "2211",
                      carrier: { code: "W6", name: "Wizz Air" },
                      source: {
                        station: { code: "MXP", name: "Milan Malpensa", gps: { lat: 45.63, lng: 8.72 }, city: { name: "Milan", country: { code: "IT", name: "Italy" } } },
                        localTime: "2027-02-07T18:00:00",
                      },
                      destination: {
                        station: { code: "VNO", name: "Vilnius" },
                        localTime: "2027-02-07T21:45:00",
                      },
                    },
                  }],
                },
              },
            ],
          },
        },
      },
      "EUR",
      "inbound"
    );
    expect(owLegs).toHaveLength(1);
    expect(owLegs[0].route.latitude).toBeCloseTo(45.63, 2);

    const matrix: FareMatrix = {
      routesByOrigin: { VNO: [bgyRoute] },
      routeMeta: { BGY: bgyRoute, MXP: mxpRoute },
      outboundByDest: {
        BGY: [{ origin: "VNO", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00", price: 22, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" }],
      },
      inboundByDest: {
        BGY: [{ origin: "BGY", destination: "VNO", day: "2027-02-07", departureTime: "2027-02-07T10:00:00", arrivalTime: "2027-02-07T13:30:00", price: 80, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" }],
      },
      outboundLegs: [],
      inboundLegs: owLegs.map((l) => l.fare),
      cityCoords: { BGY: { lat: 45.67, lng: 9.7 }, MXP: { lat: 45.63, lng: 8.72 } },
      providerTrips: [],
      fetchedAt: Date.now(),
      failedRoutes: [],
    };

    const res = buildTripsFromMatrix(matrix, baseParams, {}, false);
    expect(res.allTrips).toHaveLength(2);
    const best = res.allTrips[0];
    expect(best.isMixedAirline).toBe(true);
    expect(best.isDestAirportSwap).toBe(true);
    expect(best.metroKey).toBe("MILAN");
    expect(best.totalPrice).toBe(46);
    expect(best.bookingLinks.map((l) => l.label)).toEqual([
      "Book Out (Ryanair)",
      "Book Back (Wizz Air)",
    ]);
    expect(best.bookingLinks.every((l) => !l.url.includes("kiwi.com"))).toBe(true);

    const noCross = buildTripsFromMatrix(matrix, { ...baseParams, allowCrossAirline: false }, {}, false);
    expect(noCross.allTrips).toHaveLength(1);
    expect(noCross.allTrips[0].isMixedAirline).toBe(false);

    const noMetro = buildTripsFromMatrix(matrix, { ...baseParams, allowMetroPairing: false }, {}, false);
    expect(noMetro.allTrips).toHaveLength(1);
    expect(noMetro.allTrips[0].isDestAirportSwap).toBe(false);

    const dayDeps = getOneDayDepartures(matrix, "2027-02-05", baseParams, "evening");
    expect(dayDeps).toHaveLength(1);
    expect(dayDeps[0].fare.destination).toBe("BGY");
  });

  it("handles booking links with zero Kiwi URLs and round-trips query params", () => {
    const rt = parseKiwiResponse(
      {
        data: {
          returnItineraries: {
            __typename: "Itineraries",
            itineraries: [{
              price: { amount: "67" },
              bookingOptions: { edges: [{ node: { bookingUrl: "/en/booking/?t=w6" } }] },
              outbound: { sectorSegments: [{ segment: { code: "1913", carrier: { code: "W6", name: "Wizz Air" }, source: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-05T19:00:00" }, destination: { station: { code: "BCN", name: "Barcelona", city: { name: "Barcelona", country: { code: "ES", name: "Spain" } } }, localTime: "2027-02-05T21:35:00" } } }] },
              inbound: { sectorSegments: [{ segment: { code: "1914", carrier: { code: "W6", name: "Wizz Air" }, source: { station: { code: "BCN", name: "Barcelona" }, localTime: "2027-02-07T18:00:00" }, destination: { station: { code: "VNO", name: "Vilnius" }, localTime: "2027-02-07T22:25:00" } } }] },
            }],
          },
        },
      },
      "EUR"
    );
    const links = buildBookingLinks(rt[0].outbound, rt[0].inbound, "/en/booking/?t=w6");
    expect(links).toHaveLength(1);
    expect(links[0].label).toBe("Book on Wizz Air");
    expect(links[0].url).not.toContain("kiwi.com");

    const skLinks = buildBookingLinks(
      { ...rt[0].outbound, carrierCode: "SK", carrierName: "SAS" },
      { ...rt[0].inbound, carrierCode: "SK", carrierName: "SAS" }
    );
    expect(skLinks[0].kind).toBe("google");

    const frUrls = buildBookingUrls(
      { ...rt[0].outbound, carrierCode: "FR", carrierName: "Ryanair" },
      { ...rt[0].inbound, carrierCode: "FR", carrierName: "Ryanair" }
    );
    expect(frUrls[0]).toContain("isReturn=true");

    const good = scoreTrip(
      { origin: "VNO", destination: "BGY", day: "2027-02-05", departureTime: "2027-02-05T19:00:00", arrivalTime: "2027-02-05T20:35:00", price: 22, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
      { origin: "BGY", destination: "VNO", day: "2027-02-07", departureTime: "2027-02-07T17:00:00", arrivalTime: "2027-02-07T20:30:00", price: 25, currency: "EUR", carrierCode: "FR", carrierName: "Ryanair" },
      bgyRoute,
      {}
    );
    expect(good.metroKey).toBe("MILAN");

    const q = serializeParamsToQuery({
      ...baseParams,
      allowCrossAirline: false,
      allowMetroPairing: false,
      includeOtherAirlines: false,
      selectedAirlines: ["wizz", "airbaltic"],
    });
    const parsed = parseParamsFromQuery(`?${q}`, baseParams);
    expect(parsed.allowCrossAirline).toBe(false);
    expect(parsed.allowMetroPairing).toBe(false);
    expect(parsed.includeOtherAirlines).toBe(false);
    expect(parsed.selectedAirlines).toEqual(["wizz", "airbaltic"]);
  });
});
