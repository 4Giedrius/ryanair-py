import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, PlaneTakeoff, Plus, X } from "lucide-react";
import { ORIGIN_METRO_PRESETS } from "../engine/metro";
import { countryCodeToFlag } from "../engine/scoring";
import type { AirportOption } from "../engine/types";

interface OriginPickerProps {
  selectedOrigins: string[];
  airports: AirportOption[];
  onChange: (origins: string[]) => void;
}

const ORIGIN_PRESETS: Array<{ label: string; codes: string[]; flag: string }> = [
  { label: "VNO + KUN", codes: ["VNO", "KUN"], flag: "🇱🇹" },
  { label: "All LT", codes: ["VNO", "KUN", "PLQ"], flag: "🇱🇹" },
  { label: "RIX", codes: ["RIX"], flag: "🇱🇻" },
  { label: "WAW / WMI", codes: ["WAW", "WMI"], flag: "🇵🇱" },
  { label: "London", codes: ["STN", "LTN", "LGW"], flag: "🇬🇧" },
  { label: "DUB", codes: ["DUB"], flag: "🇮🇪" },
];

export function OriginPicker({ selectedOrigins, airports, onChange }: OriginPickerProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const airportByCode = useMemo(() => {
    const map: Record<string, AirportOption> = {};
    for (const a of airports) map[a.code] = a;
    return map;
  }, [airports]);

  const metroMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ORIGIN_METRO_PRESETS.slice(0, 4);
    return ORIGIN_METRO_PRESETS.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.keywords.includes(q) ||
        p.codes.some((c) => c.toLowerCase().includes(q))
    ).slice(0, 5);
  }, [query]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const available = airports.filter((a) => !selectedOrigins.includes(a.code));
    if (!q) return available.slice(0, 10);
    return available
      .filter(
        (a) =>
          a.code.toLowerCase().includes(q) ||
          a.cityName.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          a.countryName.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [airports, query, selectedOrigins]);

  const addOrigin = (code: string) => {
    const up = code.trim().toUpperCase();
    if (!up || selectedOrigins.includes(up)) return;
    onChange([...selectedOrigins, up]);
    setQuery("");
    setOpen(false);
  };

  const applyMetro = (codes: string[]) => {
    onChange(Array.from(new Set(codes)));
    setQuery("");
    setOpen(false);
  };

  const removeOrigin = (code: string) => {
    if (selectedOrigins.length <= 1) return;
    onChange(selectedOrigins.filter((c) => c !== code));
  };

  return (
    <div ref={containerRef} className="relative">
      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-300">
        <PlaneTakeoff className="h-3.5 w-3.5 text-[#073590] dark:text-sky-400" />
        From Airports / Cities
      </label>

      <div
        className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm transition focus-within:border-[#073590] focus-within:ring-2 focus-within:ring-[#073590]/15 dark:border-slate-700 dark:bg-slate-800"
        onClick={() => setOpen(true)}
      >
        {selectedOrigins.map((code) => {
          const info = airportByCode[code];
          return (
            <span
              key={code}
              className="inline-flex items-center gap-1 rounded-lg bg-[#073590]/10 px-2 py-0.5 text-xs font-semibold text-[#073590] dark:bg-sky-900/50 dark:text-sky-200"
              title={info ? `${info.name}, ${info.countryName}` : code}
            >
              {info ? countryCodeToFlag(info.countryCode) : "✈️"} {code}
              {selectedOrigins.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeOrigin(code);
                  }}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-[#073590]/20"
                  aria-label={`Remove ${code}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        })}

        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) {
              e.preventDefault();
              if (suggestions.length > 0) {
                addOrigin(suggestions[0].code);
              } else if (metroMatches.length > 0) {
                applyMetro(metroMatches[0].codes);
              } else if (/^[a-zA-Z]{3}$/.test(query.trim())) {
                addOrigin(query.trim());
              }
            }
          }}
          placeholder={selectedOrigins.length ? "Add airport or city…" : "e.g. VNO, London"}
          className="min-w-[110px] flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
        />
      </div>

      <div className="mt-1.5 flex flex-wrap gap-1">
        {ORIGIN_PRESETS.map((preset) => {
          const isActive =
            preset.codes.length === selectedOrigins.length &&
            preset.codes.every((c) => selectedOrigins.includes(c));
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChange(preset.codes)}
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium transition ${
                isActive
                  ? "bg-[#073590] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              {preset.flag} {preset.label}
            </button>
          );
        })}
      </div>

      {open &&
        (metroMatches.length > 0 ||
          suggestions.length > 0 ||
          /^[a-zA-Z]{3}$/.test(query.trim())) && (
          <div className="absolute z-40 mt-1 max-h-72 w-full min-w-[270px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800">
            {metroMatches.length > 0 && (
              <div className="mb-1 border-b border-slate-100 pb-1 dark:border-slate-700">
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                  Metro / Country Groups
                </div>
                {metroMatches.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => applyMetro(m.codes)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                      <Building2 className="h-3.5 w-3.5 text-[#073590] dark:text-sky-400" />
                      {countryCodeToFlag(m.countryCode)} {m.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {m.codes.join(", ")}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {suggestions.map((a) => (
              <button
                key={a.code}
                type="button"
                onClick={() => addOrigin(a.code)}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <span className="truncate">
                  <span className="mr-1.5">{countryCodeToFlag(a.countryCode)}</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {a.cityName}
                  </span>
                  <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {a.name}
                  </span>
                </span>
                <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                  {a.code}
                </span>
              </button>
            ))}

            {suggestions.length === 0 && /^[a-zA-Z]{3}$/.test(query.trim()) && (
              <button
                type="button"
                onClick={() => addOrigin(query.trim())}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-[#073590] hover:bg-slate-100 dark:text-sky-300 dark:hover:bg-slate-700"
              >
                <Plus className="h-4 w-4" />
                Add IATA code <strong>{query.trim().toUpperCase()}</strong>
              </button>
            )}
          </div>
        )}
    </div>
  );
}
