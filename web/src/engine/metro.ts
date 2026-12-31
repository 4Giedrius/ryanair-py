export interface MetroAreaDef {
  key: string;
  name: string;
  countryCode: string;
  airports: string[];
}

export const METRO_AREAS: MetroAreaDef[] = [
  { key: "MILAN", name: "Milan", countryCode: "IT", airports: ["MXP", "BGY", "LIN"] },
  { key: "LONDON", name: "London", countryCode: "GB", airports: ["STN", "LTN", "LGW", "LHR", "LCY", "SEN"] },
  { key: "ROME", name: "Rome", countryCode: "IT", airports: ["FCO", "CIA"] },
  { key: "PARIS", name: "Paris", countryCode: "FR", airports: ["CDG", "ORY", "BVA"] },
  { key: "BRUSSELS", name: "Brussels", countryCode: "BE", airports: ["BRU", "CRL"] },
  { key: "STOCKHOLM", name: "Stockholm", countryCode: "SE", airports: ["ARN", "NYO", "BMA", "VST"] },
  { key: "OSLO", name: "Oslo", countryCode: "NO", airports: ["OSL", "TRF"] },
  { key: "WARSAW", name: "Warsaw", countryCode: "PL", airports: ["WAW", "WMI", "RDO"] },
  { key: "VENICE", name: "Venice", countryCode: "IT", airports: ["VCE", "TSF"] },
  { key: "BARCELONA", name: "Barcelona", countryCode: "ES", airports: ["BCN", "GRO", "REU"] },
  { key: "FRANKFURT", name: "Frankfurt", countryCode: "DE", airports: ["FRA", "HHN"] },
  { key: "DUSSELDORF", name: "Düsseldorf", countryCode: "DE", airports: ["DUS", "NRN", "CGN"] },
  { key: "TENERIFE", name: "Tenerife", countryCode: "ES", airports: ["TFS", "TFN"] },
  { key: "GLASGOW", name: "Glasgow", countryCode: "GB", airports: ["GLA", "PIK"] },
  { key: "BELFAST", name: "Belfast", countryCode: "GB", airports: ["BFS", "BHD"] },
  { key: "BUCHAREST", name: "Bucharest", countryCode: "RO", airports: ["OTP", "BBU"] },
  { key: "ISTANBUL", name: "Istanbul", countryCode: "TR", airports: ["IST", "SAW"] },
];

const AIRPORT_TO_METRO: Record<string, MetroAreaDef> = {};
for (const area of METRO_AREAS) {
  for (const code of area.airports) {
    AIRPORT_TO_METRO[code] = area;
  }
}

export function getMetroInfo(
  iataCode: string,
  fallbackCityName = "",
  fallbackCountryCode = ""
): { key: string; name: string; airports: string[]; countryCode: string } {
  const code = (iataCode || "").toUpperCase();
  const hit = AIRPORT_TO_METRO[code];
  if (hit) return hit;
  return {
    key: code,
    name: fallbackCityName || code,
    airports: [code],
    countryCode: (fallbackCountryCode || "").toUpperCase(),
  };
}

export interface OriginGroupPreset {
  key: string;
  label: string;
  countryCode: string;
  codes: string[];
  keywords: string;
}

export const ORIGIN_METRO_PRESETS: OriginGroupPreset[] = [
  { key: "lt", label: "All Lithuania", countryCode: "LT", codes: ["VNO", "KUN", "PLQ"], keywords: "lithuania vilnius kaunas palanga lt" },
  { key: "vno-kun", label: "Vilnius + Kaunas", countryCode: "LT", codes: ["VNO", "KUN"], keywords: "vilnius kaunas vno kun" },
  { key: "london", label: "All London", countryCode: "GB", codes: ["STN", "LTN", "LGW"], keywords: "london stansted luton gatwick uk" },
  { key: "milan", label: "All Milan", countryCode: "IT", codes: ["MXP", "BGY"], keywords: "milan bergamo malpensa italy" },
  { key: "warsaw", label: "All Warsaw", countryCode: "PL", codes: ["WAW", "WMI"], keywords: "warsaw modlin chopin poland" },
  { key: "rome", label: "All Rome", countryCode: "IT", codes: ["FCO", "CIA"], keywords: "rome fiumicino ciampino italy" },
  { key: "brussels", label: "All Brussels", countryCode: "BE", codes: ["BRU", "CRL"], keywords: "brussels charleroi belgium" },
  { key: "oslo", label: "All Oslo", countryCode: "NO", codes: ["OSL", "TRF"], keywords: "oslo torp sandefjord norway" },
  { key: "stockholm", label: "All Stockholm", countryCode: "SE", codes: ["ARN", "NYO"], keywords: "stockholm arlanda skavsta sweden" },
  { key: "paris", label: "All Paris", countryCode: "FR", codes: ["CDG", "ORY", "BVA"], keywords: "paris beauvais orly france" },
];
