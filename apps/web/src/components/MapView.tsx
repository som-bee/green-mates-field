import L from "leaflet";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MapPoint } from "../api";
import { Icon } from "../icons";
import { TAXONS, type ThemeMode } from "../types";

function popupHtml(p: MapPoint): string {
  return (
    `<div style="min-width:176px">` +
    `<strong style="font-size:0.95rem">${p.commonName}</strong>` +
    `<br/><em style="opacity:.82;font-family:'Fraunces',serif">${p.scientificName}</em>` +
    (p.localNameBn ? `<br/><span style="opacity:.86;font-family:'Tiro Bangla','Noto Sans Bengali',serif">${p.localNameBn}</span>` : "") +
    `<br/><small style="opacity:.68;text-transform:capitalize">${p.taxonGroup} · ${p.habitat}${p.fuzzed ? " · approx. 1.6 km" : ""}</small>` +
    `</div>`
  );
}

function makeSpiderIcon(p: MapPoint): L.DivIcon {
  const cls = p.fuzzed ? "spider-thumb warn" : "spider-thumb";
  const inner = p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" />` : `<span>${p.commonName.slice(0, 2).toUpperCase()}</span>`;
  return L.divIcon({ className: "", html: `<div class="${cls}">${inner}</div>`, iconSize: [40, 40], iconAnchor: [20, 20] });
}

interface MapViewProps {
  theme: ThemeMode;
  points: MapPoint[];
  taxon: string;
  setTaxon: (t: string) => void;
}

export function MapView({ theme, points, taxon, setTaxon }: MapViewProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const spiderRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, L.Layer>>(new Map());
  const spiderKeyRef = useRef<string | null>(null);
  const pointsRef = useRef<MapPoint[]>(points);
  const renderClustersRef = useRef<() => void>(() => {});
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(() => window.innerWidth >= 900);

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  const spiderfyGroup = useCallback((groupKey: string, items: MapPoint[]) => {
    const map = mapRef.current;
    const sp = spiderRef.current;
    if (!map || !sp) return;
    sp.clearLayers();
    spiderKeyRef.current = groupKey;
    const avgLat = items.reduce((s, p) => s + p.lat, 0) / items.length;
    const avgLng = items.reduce((s, p) => s + p.lng, 0) / items.length;
    const centerPx = map.latLngToLayerPoint([avgLat, avgLng]);
    const radius = Math.min(130, Math.max(58, 26 + items.length * 10));
    const accentHex = theme === "light" ? "#21573f" : "#78b896";
    const warnHex = theme === "light" ? "#9a6420" : "#d8a15d";

    items.forEach((p, idx) => {
      const angle = (2 * Math.PI * idx) / items.length - Math.PI / 2;
      const targetPx = L.point(centerPx.x + radius * Math.cos(angle), centerPx.y + radius * Math.sin(angle));
      const targetLatLng = map.layerPointToLatLng(targetPx);
      L.polyline([[avgLat, avgLng], targetLatLng], {
        color: p.fuzzed ? warnHex : accentHex,
        weight: 1.6,
        opacity: 0.72,
        dashArray: "4 4",
      }).addTo(sp);
      const m = L.marker(targetLatLng, { icon: makeSpiderIcon(p) }).bindPopup(popupHtml(p));
      m.addTo(sp);
      markersRef.current.set(p.id, m);
    });
  }, [theme]);

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, { zoomControl: false }).setView([22.885, 88.015], 12);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    spiderRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const onZoom = () => {
      spiderRef.current?.clearLayers();
      spiderKeyRef.current = null;
      renderClustersRef.current();
    };
    map.on("zoomend", onZoom);
    map.on("click", () => {
      spiderRef.current?.clearLayers();
      spiderKeyRef.current = null;
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const renderClusters = useCallback(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;
    group.clearLayers();
    markersRef.current.clear();

    const pts = pointsRef.current;
    const clusters: { key: string; px: L.Point; items: MapPoint[] }[] = [];
    for (const p of pts) {
      const px = map.latLngToLayerPoint([p.lat, p.lng]);
      const match = clusters.find((c) => c.px.distanceTo(px) <= 36);
      if (match) match.items.push(p);
      else clusters.push({ key: p.id, px, items: [p] });
    }

    const accentHex = theme === "light" ? "#21573f" : "#78b896";
    const warnHex = theme === "light" ? "#9a6420" : "#d8a15d";
    const ringHex = theme === "light" ? "#fbf9f4" : "#0b110f";

    for (const c of clusters) {
      if (c.items.length === 1) {
        const p = c.items[0];
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: 9,
          color: ringHex,
          fillColor: p.fuzzed ? warnHex : accentHex,
          fillOpacity: 0.92,
          weight: 2,
        }).bindPopup(popupHtml(p));
        marker.addTo(group);
        markersRef.current.set(p.id, marker);
      } else {
        const avgLat = c.items.reduce((s, p) => s + p.lat, 0) / c.items.length;
        const avgLng = c.items.reduce((s, p) => s + p.lng, 0) / c.items.length;
        const hasFuzzed = c.items.some((p) => p.fuzzed);
        const icon = L.divIcon({
          className: "",
          html: `<div class="cluster-pin ${hasFuzzed ? "warn" : ""}">${c.items.length}</div>`,
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        });
        const cm = L.marker([avgLat, avgLng], { icon }).on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          const uniqueCoords = new Set(c.items.map((x) => `${x.lat.toFixed(4)},${x.lng.toFixed(4)}`));
          if (uniqueCoords.size > 1 && map.getZoom() < 16) {
            const b = L.latLngBounds(c.items.map((x) => [x.lat, x.lng] as [number, number]));
            map.fitBounds(b.pad(0.35), { maxZoom: 17 });
          } else if (spiderKeyRef.current === c.key) {
            spiderRef.current?.clearLayers();
            spiderKeyRef.current = null;
          } else {
            spiderfyGroup(c.key, c.items);
          }
        });
        cm.addTo(group);
        for (const p of c.items) markersRef.current.set(p.id, cm);
      }
    }
  }, [spiderfyGroup, theme]);

  renderClustersRef.current = renderClusters;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    spiderRef.current?.clearLayers();
    spiderKeyRef.current = null;
    if (points.length > 0) {
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
      map.fitBounds(bounds.pad(0.28), { maxZoom: 14 });
    }
    renderClusters();
  }, [points, renderClusters]);

  useEffect(() => {
    if (!focusId || !mapRef.current) return;
    const map = mapRef.current;
    const p = pointsRef.current.find((x) => x.id === focusId);
    if (!p) return;
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 14), { animate: true });
    const targetPx = map.latLngToLayerPoint([p.lat, p.lng]);
    const stacked = pointsRef.current.filter((x) => map.latLngToLayerPoint([x.lat, x.lng]).distanceTo(targetPx) <= 36);
    if (stacked.length > 1) spiderfyGroup(stacked[0].id, stacked);
    const m = markersRef.current.get(focusId);
    if (m && "openPopup" in m) (m as L.Marker | L.CircleMarker).openPopup();
  }, [focusId, spiderfyGroup]);

  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Verified Atlas</span>
          <h2>Species Map</h2>
          <p className="desktop-only-copy">
            Green pins mark exact coordinates; ochre pins snap sensitive species to a ~1.6 km grid.
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className="pill pill-ok mono">{points.length} verified</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
          >
            <Icon name="layers" size={14} /> {drawerOpen ? "Hide Pins" : "Show Pins"}
          </button>
        </div>
      </div>

      <div className="chip-rail" style={{ marginBottom: 12 }}>
        {TAXONS.map((t) => (
          <button key={t} className={`chip ${taxon === t ? "active" : ""}`} onClick={() => setTaxon(t)}>
            {t === "all" ? "All Taxa" : t}
          </button>
        ))}
      </div>

      <div className="map-explorer">
        <div ref={elRef} className={`map-stage ${theme === "dark" ? "tiles-dark" : "tiles-paper"}`} />

        {/* Theme-aware floating legend */}
        <div className="map-legend mono">
          <span><i className="leg-dot" /> Exact</span>
          <span><i className="leg-dot warn" /> Fuzzed (~1.6 km)</span>
        </div>

        {/* Theme-aware collapsible pins drawer */}
        {drawerOpen && (
          <aside className="map-drawer">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <strong style={{ fontSize: "0.86rem" }}>Recent Verified Pins</strong>
              <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setDrawerOpen(false)} aria-label="Collapse">
                <Icon name="close" size={14} />
              </button>
            </div>
            {!points.length && <div className="muted" style={{ fontSize: "0.82rem" }}>Verify sightings in Review to populate the map.</div>}
            <div className="map-drawer-list">
              {points.slice(0, 30).map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={`pin-row ${focusId === p.id ? "active" : ""}`}
                  onClick={() => {
                    setFocusId(p.id);
                    if (window.innerWidth < 760) setDrawerOpen(false);
                  }}
                >
                  {p.thumbUrl ? <img src={p.thumbUrl} alt="" /> : <div className="pin-thumb-fallback" />}
                  <div style={{ minWidth: 0, textAlign: "left" }}>
                    <div className="pin-name">{p.commonName}</div>
                    <div className="sci-line" style={{ fontSize: "0.75rem" }}><em>{p.scientificName}</em></div>
                    <div className="faint" style={{ textTransform: "capitalize" }}>
                      {p.taxonGroup}{p.fuzzed ? " · approx." : ""}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
