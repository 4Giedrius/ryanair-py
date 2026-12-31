import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { formatShortDay } from "../engine/datetime";
import { countryCodeToFlag, formatMoney, getAirlineGroup } from "../engine/scoring";
import type { ScoredTrip } from "../engine/types";

interface RouteMapProps {
  trips: ScoredTrip[];
  onSelectCity: (cityQuery: string) => void;
}

export function RouteMap({ trips, onSelectCity }: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { scrollWheelZoom: true }).setView([50, 12], 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 12,
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const withCoords = trips.filter(
      (t): t is ScoredTrip & { latitude: number; longitude: number } =>
        t.latitude !== null && t.longitude !== null
    );

    const bounds: Array<[number, number]> = [];
    for (const t of withCoords) {
      bounds.push([t.latitude, t.longitude]);
      const bg =
        t.leaveDays === 0 ? "#059669" : t.leaveDays === 1 ? "#073590" : "#d97706";
      const label = `${t.metroName || t.cityName} · ${formatMoney(t.totalPrice, t.currency)} · ${t.leaveDays}d`;

      const icon = L.divIcon({
        className: "fs-map-pill",
        html: `<div style="background:${bg};color:#fff;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.28);border:1.5px solid #fff;">${label}</div>`,
        iconAnchor: [40, 12],
      });

      const airlineLabel = t.isMixedAirline
        ? `${t.outboundCarrierCode}+${t.inboundCarrierCode}`
        : getAirlineGroup(t.outboundCarrierCode, t.outboundCarrierName).label;

      const popupDiv = document.createElement("div");
      popupDiv.style.minWidth = "190px";
      popupDiv.innerHTML = `
        <div style="font-weight:800;font-size:14px;margin-bottom:2px;">
          ${countryCodeToFlag(t.countryCode)} ${t.metroName || t.cityName}
        </div>
        <div style="font-size:12px;opacity:0.8;margin-bottom:6px;">
          ${airlineLabel} · ${t.outbound.origin}→${t.outbound.destination} / ${t.inbound.origin}→${t.inbound.destination}
        </div>
        <div style="font-weight:700;font-size:15px;margin-bottom:4px;">
          ${formatMoney(t.totalPrice, t.currency)}
          <span style="font-size:11px;font-weight:600;color:${bg};margin-left:6px;">${t.leaveDays} leave day${t.leaveDays === 1 ? "" : "s"}</span>
        </div>
        <div style="font-size:11px;opacity:0.85;margin-bottom:8px;">
          ${formatShortDay(t.outbound.departureTime)} → ${formatShortDay(t.inbound.departureTime)} · Timing ${Math.round(t.timingScore)}/100
        </div>
      `;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Show trips in list →";
      btn.style.cssText =
        "background:#073590;color:#fff;border:0;border-radius:8px;padding:5px 10px;font-size:11px;font-weight:700;cursor:pointer;width:100%;";
      btn.onclick = () => onSelectCity(t.metroName || t.cityName);
      popupDiv.appendChild(btn);

      L.marker([t.latitude, t.longitude], { icon })
        .bindPopup(popupDiv)
        .addTo(layer);
    }

    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 6 });
    }
  }, [trips, onSelectCity]);

  const mappedCount = trips.filter((t) => t.latitude !== null && t.longitude !== null).length;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs dark:border-slate-800">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          Showing {mappedCount} destination{mappedCount === 1 ? "" : "s"} on map
        </span>
        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> 0 leave</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#073590]" /> 1 leave</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-amber-600" /> 2+ leave</span>
        </div>
      </div>
      <div ref={containerRef} className="h-[520px] w-full" />
    </div>
  );
}
