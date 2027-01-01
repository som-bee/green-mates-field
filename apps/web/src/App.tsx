import L from "leaflet";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type AuthUser, HttpError, type MapPoint, syncSighting } from "./api";
import { compressPhoto } from "./compress";
import {
  type CachedSpecies,
  enqueueOffline,
  listCachedSpecies,
  listOfflineQueue,
  type QueuedSighting,
  removeOffline,
  saveCachedSpecies,
} from "./db";
import { extractExif } from "./exif";
import { Lightbox } from "./Lightbox";

const CACHED_USER_KEY = "gmf_cached_user_v1";
const CACHED_LOG_KEY = "gmf_cached_log_v1";

function readCachedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch { return null; }
}
function writeCachedUser(u: AuthUser | null) {
  try {
    if (u) localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u));
    else localStorage.removeItem(CACHED_USER_KEY);
  } catch {}
}
function readCachedLog(): Record<string, unknown>[] {
  try {
    const raw = localStorage.getItem(CACHED_LOG_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>[]) : [];
  } catch { return []; }
}
function writeCachedLog(rows: Record<string, unknown>[]) {
  try { localStorage.setItem(CACHED_LOG_KEY, JSON.stringify(rows.slice(0, 100))); } catch {}
}

function OfflineThumb({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string>("");
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <img src={url} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} /> : null;
}

type Tab = "capture" | "log" | "map" | "review" | "pbr" | "users";
const HABITATS = ["wetland", "agricultural", "orchard", "woodland", "pond", "roadside", "urban", "other"];
const TAXONS = ["all", "bird", "butterfly", "flora", "reptile", "mammal", "insect", "amphibian", "other"];
const LOG_FILTERS = ["all", "VERIFIED", "AI_SUGGESTED", "NEEDS_REVIEW", "UPLOADED"];

const HABITAT_EMOJI: Record<string, string> = {
  wetland: "🌾",
  agricultural: "🌱",
  orchard: "🌳",
  woodland: "🌲",
  pond: "💧",
  roadside: "🛣️",
  urban: "🏘️",
  other: "📍",
};

function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "camera":
      return <svg {...p}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>;
    case "log":
      return <svg {...p}><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>;
    case "map":
      return <svg {...p}><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>;
    case "review":
      return <svg {...p}><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>;
    case "pbr":
      return <svg {...p}><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>;
    case "users":
      return <svg {...p}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
    case "pin":
      return <svg {...p}><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>;
    case "spark":
      return <svg {...p}><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>;
    case "download":
      return <svg {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>;
    case "check":
      return <svg {...p}><polyline points="20 6 9 17 4 12"/></svg>;
    case "logout":
      return <svg {...p}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>;
    case "image":
      return <svg {...p}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>;
    case "close":
      return <svg {...p}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
    default:
      return null;
  }
}

function statusMeta(s: string): { cls: string; label: string } {
  if (s === "VERIFIED") return { cls: "badge b-ok", label: "Verified" };
  if (s === "AI_SUGGESTED") return { cls: "badge b-info", label: "AI Suggested" };
  if (s === "NEEDS_REVIEW") return { cls: "badge b-warn", label: "Needs Review" };
  if (s === "AI_PROCESSING" || s === "UPLOADED") return { cls: "badge b-warn", label: "Processing" };
  if (s === "NEEDS_PHOTO") return { cls: "badge b-bad", label: "Needs Photo" };
  if (s === "REJECTED") return { cls: "badge b-bad", label: "Rejected" };
  return { cls: "badge", label: s };
}

function confClass(pct: number) {
  if (pct >= 85) return "conf-fill";
  if (pct >= 55) return "conf-fill mid";
  return "conf-fill low";
}

function popupHtml(p: MapPoint): string {
  return (
    `<div style="min-width:170px"><strong>${p.commonName}</strong><br/><em style="opacity:.8">${p.scientificName}</em>` +
    (p.localNameBn ? `<br/>${p.localNameBn}` : "") +
    `<br/><small style="opacity:.7">${p.taxonGroup} · ${p.habitat}${p.fuzzed ? " · approx. area" : ""}</small></div>`
  );
}

function makeSpiderIcon(p: MapPoint): L.DivIcon {
  const cls = p.fuzzed ? "spider-thumb warn" : "spider-thumb";
  const inner = p.thumbUrl
    ? `<img src="${p.thumbUrl}" alt="" />`
    : `<span>${p.commonName.slice(0, 2).toUpperCase()}</span>`;
  return L.divIcon({ className: "", html: `<div class="${cls}">${inner}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] });
}

function MapCanvas({ points, focusId }: { points: MapPoint[]; focusId?: string | null }) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const spiderRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, L.Layer>>(new Map());
  const spiderKeyRef = useRef<string | null>(null);
  const pointsRef = useRef<MapPoint[]>(points);
  const renderClustersRef = useRef<() => void>(() => {});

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
    const radius = Math.min(125, Math.max(54, 24 + items.length * 10));

    items.forEach((p, idx) => {
      const angle = (2 * Math.PI * idx) / items.length - Math.PI / 2;
      const targetPx = L.point(centerPx.x + radius * Math.cos(angle), centerPx.y + radius * Math.sin(angle));
      const targetLatLng = map.layerPointToLatLng(targetPx);
      L.polyline([[avgLat, avgLng], targetLatLng], {
        color: p.fuzzed ? "#fbbf24" : "#34d399",
        weight: 1.5,
        opacity: 0.65,
        dashArray: "4 4",
      }).addTo(sp);
      const m = L.marker(targetLatLng, { icon: makeSpiderIcon(p) }).bindPopup(popupHtml(p));
      m.addTo(sp);
      markersRef.current.set(p.id, m);
    });
  }, []);

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current).setView([22.885, 88.015], 12);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    spiderRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const onZoomOrClick = () => {
      spiderRef.current?.clearLayers();
      spiderKeyRef.current = null;
      renderClustersRef.current();
    };
    map.on("zoomend", onZoomOrClick);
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

    for (const c of clusters) {
      if (c.items.length === 1) {
        const p = c.items[0];
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: 9,
          color: p.fuzzed ? "#fbbf24" : "#34d399",
          fillColor: p.fuzzed ? "#fbbf24" : "#34d399",
          fillOpacity: 0.78,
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
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });
        const cm = L.marker([avgLat, avgLng], { icon }).on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          const uniqueCoords = new Set(c.items.map((x) => `${x.lat.toFixed(4)},${x.lng.toFixed(4)}`));
          if (uniqueCoords.size > 1 && map.getZoom() < 16) {
            const b = L.latLngBounds(c.items.map((x) => [x.lat, x.lng] as [number, number]));
            map.fitBounds(b.pad(0.35), { maxZoom: 17 });
          } else {
            if (spiderKeyRef.current === c.key) {
              spiderRef.current?.clearLayers();
              spiderKeyRef.current = null;
            } else {
              spiderfyGroup(c.key, c.items);
            }
          }
        });
        cm.addTo(group);
        for (const p of c.items) markersRef.current.set(p.id, cm);
      }
    }
  }, [spiderfyGroup]);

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
    // Find any stacked siblings near this pin and spiderfy so the exact thumbnail opens cleanly.
    const targetPx = map.latLngToLayerPoint([p.lat, p.lng]);
    const stacked = pointsRef.current.filter((x) => map.latLngToLayerPoint([x.lat, x.lng]).distanceTo(targetPx) <= 36);
    if (stacked.length > 1) {
      spiderfyGroup(stacked[0].id, stacked);
    }
    const m = markersRef.current.get(focusId);
    if (m && "openPopup" in m) (m as L.Marker | L.CircleMarker).openPopup();
  }, [focusId, spiderfyGroup]);

  return <div ref={elRef} className="map-box dark-tiles" />;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authMsg, setAuthMsg] = useState("");
  const [authErr, setAuthErr] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");

  const [tab, setTab] = useState<Tab>("log");
  const [online, setOnline] = useState(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState<QueuedSighting[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Capture
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoMeta, setPhotoMeta] = useState("");
  const [lat, setLat] = useState("22.88500");
  const [lng, setLng] = useState("88.01500");
  const [gpsMsg, setGpsMsg] = useState("");
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [habitat, setHabitat] = useState("wetland");
  const [notes, setNotes] = useState("");
  const [captureMsg, setCaptureMsg] = useState("");
  const [captureErr, setCaptureErr] = useState("");
  const [saving, setSaving] = useState(false);

  // Offline species catalog + guide + lightbox
  const [speciesCatalog, setSpeciesCatalog] = useState<CachedSpecies[]>([]);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideSearch, setGuideSearch] = useState("");
  const [lightbox, setLightbox] = useState<{ src: string; title?: string; subtitle?: string } | null>(null);
  const [reidentifying, setReidentifying] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Data tabs
  const [myList, setMyList] = useState<Record<string, unknown>[]>([]);
  const [logFilter, setLogFilter] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [mapTaxon, setMapTaxon] = useState("all");
  const [focusPinId, setFocusPinId] = useState<string | null>(null);
  const [reviewQueue, setReviewQueue] = useState<Record<string, unknown>[]>([]);
  const [overrideDraft, setOverrideDraft] = useState<Record<string, { common: string; sci: string; bn?: string; taxon: string }>>({});
  const [pbr, setPbr] = useState<Awaited<ReturnType<typeof api.pbrSummary>> | null>(null);
  const [users, setUsers] = useState<Record<string, unknown>[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [selectedSighting, setSelectedSighting] = useState<Record<string, unknown> | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveToast, setLiveToast] = useState<string | null>(null);

  const tabRef = useRef<Tab>(tab);
  const mapTaxonRef = useRef(mapTaxon);
  useEffect(() => {
    tabRef.current = tab;
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [tab]);
  useEffect(() => { mapTaxonRef.current = mapTaxon; }, [mapTaxon]);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const refreshQueue = useCallback(async () => setOfflineQueue(await listOfflineQueue()), []);

  const pickPhoto = useCallback((f?: File) => {
    if (!f) return;
    setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(f); });
    setPhotoFile(f);
    setPhotoMeta(`${(f.size / (1024 * 1024)).toFixed(2)} MB raw`);
    setCapturedAt(null);

    // Read EXIF GPS & capture timestamp on-device BEFORE compression strips metadata.
    void extractExif(f).then((exif) => {
      if (exif.observedAt) setCapturedAt(exif.observedAt);
      if (exif.lat !== null && exif.lng !== null) {
        setLat(exif.lat.toFixed(5));
        setLng(exif.lng.toFixed(5));
        setGpsMsg(exif.observedAt ? "EXIF GPS + date" : "EXIF GPS");
      } else if (!gpsMsg && navigator.geolocation) {
        setGpsMsg("Acquiring GPS...");
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setLat(pos.coords.latitude.toFixed(5));
            setLng(pos.coords.longitude.toFixed(5));
            setGpsMsg(`±${Math.round(pos.coords.accuracy)}m`);
          },
          () => setGpsMsg("Manual coords")
        );
      }
    });
  }, [gpsMsg]);

  useEffect(() => {
    if (!selectedSighting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSelectedSighting(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSighting]);

  const refreshMyData = useCallback(async (u: AuthUser | null) => {
    if (!u) return;
    api.mySightings()
      .then((r) => { setMyList(r.sightings); writeCachedLog(r.sightings); })
      .catch(() => {});
    if (u.role === "reviewer" || u.role === "coordinator") {
      api.reviewQueue().then((r) => { setReviewQueue(r.queue); setReviewCount(r.queue.length); }).catch(() => {});
    }
    api.listSpecies()
      .then((r) => { setSpeciesCatalog(r.species); void saveCachedSpecies(r.species); })
      .catch(() => {});
  }, []);

  const syncAll = useCallback(async () => {
    if (!navigator.onLine || !user || syncing) return;
    const items = await listOfflineQueue();
    if (!items.length) return;
    setSyncing(true);
    try {
      for (const item of items) {
        try {
          await syncSighting(item);
          await removeOffline(item.clientUuid);
        } catch (err) {
          if (err instanceof HttpError && err.status === 401) {
            setUser(null);
            writeCachedUser(null);
            break;
          }
          await enqueueOffline({ ...item, attempts: item.attempts + 1, lastError: err instanceof Error ? err.message : String(err) });
        }
      }
      await refreshQueue();
      await refreshMyData(user);
    } finally {
      setSyncing(false);
    }
  }, [user, syncing, refreshQueue, refreshMyData]);

  useEffect(() => {
    // Hydrate immediately from cached user & log so cold-start in zero-signal treks opens Capture/My Log cleanly.
    const cachedUser = readCachedUser();
    const cachedLog = readCachedLog();
    if (cachedLog.length) setMyList(cachedLog);
    if (cachedUser) {
      setUser(cachedUser);
      setLoadingAuth(false);
    }
    api.me()
      .then((d) => {
        setUser(d.user);
        writeCachedUser(d.user);
        void refreshMyData(d.user);
      })
      .catch((err) => {
        // Clear cached session ONLY on explicit 401, never on network failure / offline.
        if (err instanceof HttpError && err.status === 401) {
          setUser(null);
          writeCachedUser(null);
        }
      })
      .finally(() => setLoadingAuth(false));
    void refreshQueue();
    void listCachedSpecies().then((s) => { if (s.length) setSpeciesCatalog(s); }).catch(() => {});
  }, [refreshQueue, refreshMyData]);

  // Retry pending offline queue periodically whenever online (handles flaky/flapping trek signal).
  useEffect(() => {
    if (!user || !online || offlineQueue.length === 0) return;
    const timer = setInterval(() => { void syncAll(); }, 25_000);
    return () => clearInterval(timer);
  }, [user, online, offlineQueue.length, syncAll]);

  useEffect(() => {
    const onOnline = () => { setOnline(true); void syncAll(); };
    const onOffline = () => { setOnline(false); setLiveConnected(false); };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [syncAll]);

  // Real-time SSE updates backed by Postgres LISTEN/NOTIFY (auto-reconnects on flaky signal).
  useEffect(() => {
    if (!user || !online || typeof EventSource === "undefined") {
      setLiveConnected(false);
      return;
    }
    const es = new EventSource("/api/events", { withCredentials: true });
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;

    const showToast = (msg: string) => {
      setLiveToast(msg);
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setLiveToast(null), 3200);
    };

    const scheduleRefresh = (ev: { status: string; mine?: boolean; type?: string; sightingId?: string }) => {
      if (ev.type === "sighting_deleted" && ev.sightingId) {
        setSelectedSighting((cur) => (cur && String(cur.id) === ev.sightingId ? null : cur));
        setMyList((prev) => {
          const next = prev.filter((x) => String(x.id) !== ev.sightingId);
          writeCachedLog(next);
          return next;
        });
        setReviewQueue((prev) => {
          const next = prev.filter((x) => String(x.id) !== ev.sightingId);
          setReviewCount(next.length);
          return next;
        });
      }
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (ev.mine || ev.type === "sighting_deleted") {
          api.mySightings().then((r) => { setMyList(r.sightings); writeCachedLog(r.sightings); }).catch(() => {});
        }
        if (user.role === "reviewer" || user.role === "coordinator") {
          api.reviewQueue().then((r) => { setReviewQueue(r.queue); setReviewCount(r.queue.length); }).catch(() => {});
        }
        if (tabRef.current === "map" && (ev.status === "VERIFIED" || ev.type === "sighting_deleted")) {
          api.mapPoints(mapTaxonRef.current).then((r) => setMapPoints(r.points)).catch(() => {});
        }
        if (tabRef.current === "pbr") {
          api.pbrSummary().then(setPbr).catch(() => {});
        }
      }, 250);
    };

    es.addEventListener("ready", () => setLiveConnected(true));
    es.addEventListener("sighting", (raw) => {
      try {
        const ev = JSON.parse((raw as MessageEvent).data) as { status: string; mine?: boolean; type?: string; sightingId?: string };
        scheduleRefresh(ev);
        if (ev.type === "sighting_deleted") {
          if (ev.mine) showToast("Sighting deleted");
        } else if (ev.status !== "UPLOADED") {
          const label = statusMeta(ev.status).label;
          showToast(ev.mine ? `Your sighting is now ${label}` : `Queue updated · ${label}`);
        }
      } catch {
        // Ignore malformed SSE payloads.
      }
    });
    es.onerror = () => setLiveConnected(false);

    return () => {
      setLiveConnected(false);
      if (refreshTimer) clearTimeout(refreshTimer);
      if (toastTimer) clearTimeout(toastTimer);
      es.close();
    };
  }, [user, online]);

  useEffect(() => {
    if (!user) return;
    if (tab === "log") api.mySightings().then((r) => { setMyList(r.sightings); writeCachedLog(r.sightings); }).catch(() => {});
    if (tab === "map") api.mapPoints(mapTaxon).then((r) => setMapPoints(r.points)).catch(() => {});
    if (tab === "review" && (user.role === "reviewer" || user.role === "coordinator")) {
      api.reviewQueue().then((r) => { setReviewQueue(r.queue); setReviewCount(r.queue.length); }).catch(() => {});
    }
    if (tab === "pbr") api.pbrSummary().then(setPbr).catch(() => {});
    if (tab === "users" && user.role === "coordinator") api.listUsers().then((r) => setUsers(r.users)).catch(() => {});
  }, [tab, user, mapTaxon]);

  const filteredLog = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return myList.filter((s) => {
      if (logFilter !== "all" && String(s.status) !== logFilter) return false;
      if (!q) return true;
      return `${s.confirmed_common || ""} ${s.ai_common || ""} ${s.confirmed_scientific || ""} ${s.ai_scientific || ""} ${s.habitat || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [myList, logFilter, logSearch]);

  const logStats = useMemo(() => {
    const verified = myList.filter((s) => s.status === "VERIFIED").length;
    const suggested = myList.filter((s) => s.status === "AI_SUGGESTED").length;
    const review = myList.filter((s) => s.status === "NEEDS_REVIEW").length;
    return { total: myList.length, verified, suggested, review };
  }, [myList]);

  const locate = () => {
    if (!navigator.geolocation) { setGpsMsg("Geolocation unavailable"); return; }
    setGpsMsg("Acquiring GPS...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        setGpsMsg(`Locked ±${Math.round(pos.coords.accuracy)}m`);
      },
      () => setGpsMsg("GPS blocked — manual coordinates")
    );
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr("");
    setAuthMsg("");
    try {
      if (authMode === "login") {
        const res = await api.login(email, password);
        setUser(res.user);
        writeCachedUser(res.user);
        void refreshMyData(res.user);
      } else {
        const res = await api.register(email, password, displayName);
        if (res.pendingApproval) { setAuthMsg(res.message || "Pending coordinator approval."); setAuthMode("login"); }
        else if (res.user) { setUser(res.user); writeCachedUser(res.user); void refreshMyData(res.user); }
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveSighting = async (e: React.FormEvent) => {
    e.preventDefault();
    setCaptureErr("");
    setCaptureMsg("");
    if (!photoFile) { setCaptureErr("Please choose or capture a photo first."); return; }
    setSaving(true);
    try {
      const { blob, mimeType } = await compressPhoto(photoFile);
      const item: QueuedSighting = {
        clientUuid: crypto.randomUUID(),
        photoBlob: blob,
        mimeType,
        lat: Number(lat),
        lng: Number(lng),
        habitat,
        notes: notes.trim(),
        observedAt: capturedAt || new Date().toISOString(),
        attempts: 0,
        lastError: null,
        createdAt: new Date().toISOString(),
      };
      await enqueueOffline(item);
      await refreshQueue();
      setPhotoFile(null);
      setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
      setPhotoMeta("");
      setCapturedAt(null);
      setNotes("");
      if (navigator.onLine) {
        setCaptureMsg(`Compressed to ${Math.round(blob.size / 1024)} KB — uploading to R2...`);
        await syncAll();
        setCaptureMsg("Uploaded! Worker is running EXIF strip & AI triage now.");
      } else {
        setCaptureMsg("Saved offline — will auto-sync when signal returns.");
      }
    } catch (err) {
      setCaptureErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async (id: string, action: "confirm" | "override" | "needs_photo" | "reject") => {
    const draft = overrideDraft[id];
    const body: Record<string, unknown> = { action };
    if (action === "override") {
      if (!draft?.common || !draft?.sci) return;
      body.commonName = draft.common;
      body.scientificName = draft.sci;
      if (draft.bn) body.localNameBn = draft.bn;
      body.taxonGroup = draft.taxon || "other";
    }
    await api.submitReview(id, body);
    const r = await api.reviewQueue();
    setReviewQueue(r.queue);
    setReviewCount(r.queue.length);
  };

  const handleReidentify = async (id: string) => {
    setReidentifying((p) => ({ ...p, [id]: true }));
    try {
      await api.reidentify(id);
      const r = await api.reviewQueue();
      setReviewQueue(r.queue);
      setReviewCount(r.queue.length);
    } finally {
      setReidentifying((p) => ({ ...p, [id]: false }));
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await api.deleteSighting(id);
      setConfirmDeleteId(null);
      setSelectedSighting((cur) => (cur && String(cur.id) === id ? null : cur));
      setMyList((prev) => {
        const next = prev.filter((x) => String(x.id) !== id);
        writeCachedLog(next);
        return next;
      });
      setReviewQueue((prev) => {
        const next = prev.filter((x) => String(x.id) !== id);
        setReviewCount(next.length);
        return next;
      });
      if (tabRef.current === "map") api.mapPoints(mapTaxonRef.current).then((r) => setMapPoints(r.points)).catch(() => {});
      if (tabRef.current === "pbr") api.pbrSummary().then(setPbr).catch(() => {});
    } catch (err) {
      setLiveToast(err instanceof Error ? err.message : "Delete failed");
      setTimeout(() => setLiveToast(null), 3200);
    } finally {
      setDeletingId(null);
    }
  };

  const filteredGuide = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    if (!q) return speciesCatalog;
    return speciesCatalog.filter((s) =>
      `${s.common_name} ${s.scientific_name} ${s.local_name_bn} ${s.taxon_group}`.toLowerCase().includes(q)
    );
  }, [speciesCatalog, guideSearch]);

  if (loadingAuth) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }} className="muted">
        Loading Green Mates Field...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <div className="ambient-grid" />
        <div className="auth-page">
          <div className="auth-hero">
            <span className="eyebrow">Tarakeshwar Green Mates · West Bengal</span>
            <h1>Field biodiversity, captured offline &amp; verified by AI.</h1>
            <p>
              Document birds, butterflies, flora, and wildlife straight from low-signal treks. Photos strip EXIF
              privately on Cloudflare R2, triage through our Zero-Trust AI Gateway, and compile directly into the
              People&apos;s Biodiversity Register.
            </p>
            <div className="auth-pills">
              <span className="auth-pill">Offline-first PWA</span>
              <span className="auth-pill">AI Vision Triage</span>
              <span className="auth-pill">Sensitive GPS Fuzzing</span>
              <span className="auth-pill">PBR Exports</span>
            </div>
          </div>

          <div className="card auth-card" style={{ padding: 22 }}>
            <div className="brand" style={{ marginBottom: 18 }}>
              <div className="brand-mark"><img src="/icon.svg" alt="" /></div>
              <div>
                <h1>Green Mates Field</h1>
                <div className="sub">Contributor &amp; Reviewer Portal</div>
              </div>
            </div>
            <div className="chips" style={{ marginBottom: 16 }}>
              <button type="button" className={`chip ${authMode === "login" ? "active" : ""}`} onClick={() => setAuthMode("login")}>Sign In</button>
              <button type="button" className={`chip ${authMode === "register" ? "active" : ""}`} onClick={() => setAuthMode("register")}>Request Access</button>
            </div>
            <form onSubmit={handleAuth}>
              {authMode === "register" && (
                <div className="field">
                  <label>Full Name</label>
                  <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your name" />
                </div>
              )}
              <div className="field">
                <label>Email</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@greenmates.org" />
              </div>
              <div className="field">
                <label>Password</label>
                <input type="password" required minLength={authMode === "register" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <button className="btn btn-primary btn-lg" style={{ width: "100%", marginTop: 4 }} type="submit">
                {authMode === "login" ? "Sign In" : "Request Account"}
              </button>
              {authErr && <div className="err">{authErr}</div>}
              {authMsg && <div className="ok-msg">{authMsg}</div>}
            </form>
          </div>
        </div>
      </>
    );
  }

  const canReview = user.role === "reviewer" || user.role === "coordinator";
  const isCoord = user.role === "coordinator";
  const navItems: { id: Tab; label: string; shortLabel: string; icon: string; badge?: number }[] = [
    { id: "capture", label: "Capture", shortLabel: "Capture", icon: "camera" },
    { id: "log", label: "My Log", shortLabel: "Log", icon: "log", badge: offlineQueue.length || undefined },
    { id: "map", label: "Map", shortLabel: "Map", icon: "map" },
    ...(canReview ? [{ id: "review" as Tab, label: "Review", shortLabel: "Review", icon: "review", badge: reviewCount || undefined }] : []),
    { id: "pbr", label: "PBR", shortLabel: "PBR", icon: "pbr" },
    ...(isCoord ? [{ id: "users" as Tab, label: "Users", shortLabel: "Users", icon: "users" }] : []),
  ];

  const maxTaxonCount = Math.max(1, ...(pbr?.byTaxon.map((t) => t.count) || [1]));
  const maxHabitatCount = Math.max(1, ...(pbr?.byHabitat.map((h) => h.count) || [1]));

  return (
    <>
      <div className="ambient-grid" />
      <div className="app-shell">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark"><img src="/icon.svg" alt="" /></div>
            <div className="brand-text">
              <h1>Green Mates Field</h1>
              <div className="sub">{user.displayName} · <span style={{ textTransform: "capitalize" }}>{user.role}</span></div>
            </div>
          </div>

          <nav className="desktop-nav" aria-label="Primary">
            {navItems.map((n) => (
              <button key={n.id} className={tab === n.id ? "active" : ""} onClick={() => setTab(n.id)}>
                <Icon name={n.icon} size={15} />
                <span>{n.label}</span>
                {n.badge ? <span className="nav-count">{n.badge}</span> : null}
              </button>
            ))}
          </nav>

          <div className="header-right">
            <span
              className={`net-pill ${online ? "" : "off"}`}
              title={online ? (liveConnected ? "Online · Live SSE connected" : "Online · Reconnecting live stream") : "Offline mode"}
            >
              <span className={`status-dot ${online ? (liveConnected ? "live" : "") : "off"}`} style={{ marginRight: 0 }} />
              <span className="net-label">{online ? (liveConnected ? "Live" : "Online") : "Offline"}</span>
            </span>
            {offlineQueue.length > 0 && (
              <button className="btn btn-warn btn-sm" onClick={() => void syncAll()} disabled={syncing || !online}>
                {syncing ? "Syncing..." : `Sync ${offlineQueue.length}`}
              </button>
            )}
            <button className="icon-btn" onClick={() => { writeCachedUser(null); writeCachedLog([]); api.logout().finally(() => setUser(null)); }} title="Sign Out" aria-label="Sign Out">
              <Icon name="logout" size={15} />
            </button>
          </div>
        </header>

        {/* CAPTURE STUDIO */}
        {tab === "capture" && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">Field Entry</span>
                <h2>Capture Sighting</h2>
                <p>Compress on-device, auto-read EXIF GPS, and queue for AI species triage.</p>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setGuideOpen(true)}>
                Guide ({speciesCatalog.length})
              </button>
            </div>

            <form className="capture-grid" onSubmit={handleSaveSighting}>
              <div>
                <div className="dropzone">
                  {previewUrl ? (
                    <>
                      <img src={previewUrl} alt="Sighting preview" />
                      <div className="dropzone-overlay">
                        <span className="badge b-glass mono">{photoMeta}</span>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm b-glass" onClick={() => cameraInputRef.current?.click()}>
                            <Icon name="camera" size={14} /> Retake
                          </button>
                          <button type="button" className="btn btn-sm b-glass" onClick={() => galleryInputRef.current?.click()}>
                            <Icon name="image" size={14} /> Gallery
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="dropzone-empty">
                      <div className="dropzone-icon"><Icon name="camera" size={24} /></div>
                      <div style={{ fontWeight: 600, fontSize: "1rem", marginBottom: 4 }}>Add a sighting photo</div>
                      <div className="muted">Auto-resized &amp; EXIF stripped on upload</div>
                      <div className="capture-actions">
                        <button type="button" className="btn btn-primary" onClick={() => cameraInputRef.current?.click()}>
                          <Icon name="camera" size={16} /> Camera
                        </button>
                        <button type="button" className="btn" onClick={() => galleryInputRef.current?.click()}>
                          <Icon name="image" size={16} /> Gallery
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={(e) => { pickPhoto(e.target.files?.[0]); e.currentTarget.value = ""; }}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => { pickPhoto(e.target.files?.[0]); e.currentTarget.value = ""; }}
                />
              </div>

              <div className="card" style={{ marginBottom: 0 }}>
                <div className="gps-bar">
                  <div style={{ minWidth: 0 }}>
                    <div className="lbl" style={{ fontFamily: "var(--mono)", fontSize: "0.66rem", color: "var(--muted)", textTransform: "uppercase" }}>Coordinates</div>
                    <div className="faint mono">{gpsMsg || "Tap to acquire GPS"}</div>
                  </div>
                  <button type="button" className="btn btn-sm" onClick={locate}>
                    <Icon name="pin" size={14} /> {gpsMsg ? "Refresh" : "Lock GPS"}
                  </button>
                </div>
                <div className="grid-2">
                  <div className="field">
                    <label>Latitude</label>
                    <input className="mono" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>Longitude</label>
                    <input className="mono" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} required />
                  </div>
                </div>
                <div className="field">
                  <label>Habitat Type</label>
                  <div className="chip-rail">
                    {HABITATS.map((h) => (
                      <button type="button" key={h} className={`chip ${habitat === h ? "active" : ""}`} onClick={() => setHabitat(h)}>
                        {HABITAT_EMOJI[h]} {h}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label>Field Notes</label>
                  <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Behavior, count, perched on bamboo, call heard..." />
                </div>
                <button type="submit" className="btn btn-primary btn-lg" style={{ width: "100%" }} disabled={saving}>
                  <Icon name="spark" size={16} />
                  {saving ? "Compressing & Saving..." : online ? "Save & Identify" : "Save Offline"}
                </button>
                {captureErr && <div className="err">{captureErr}</div>}
                {captureMsg && <div className="ok-msg">{captureMsg}</div>}
                <div className="faint" style={{ marginTop: 10 }}>
                  Sensitive species coordinates auto-snap to a ~1.6 km grid publicly.
                </div>
              </div>
            </form>
          </>
        )}

        {/* MY LOG */}
        {tab === "log" && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">Contributor Workspace</span>
                <h2>My Sightings</h2>
                <p>Track offline sync, AI confidence, and verification outcomes.</p>
              </div>
              <button className="btn btn-primary full-mobile" onClick={() => setTab("capture")}>
                <Icon name="camera" size={15} /> New Sighting
              </button>
            </div>

            <div className="grid-kpi">
              <div className="kpi"><div className="lbl">Total Logged</div><div className="val">{logStats.total}</div><div className="sub">{offlineQueue.length} queued offline</div></div>
              <div className="kpi"><div className="lbl">Verified (PBR)</div><div className="val" style={{ color: "var(--accent)" }}>{logStats.verified}</div><div className="sub">Published to register</div></div>
              <div className="kpi"><div className="lbl">AI Suggested</div><div className="val" style={{ color: "var(--info)" }}>{logStats.suggested}</div><div className="sub">High confidence (&ge;85%)</div></div>
              <div className="kpi"><div className="lbl">Needs Review</div><div className="val" style={{ color: "var(--warn)" }}>{logStats.review}</div><div className="sub">Awaiting reviewer</div></div>
            </div>

            {offlineQueue.length > 0 && (
              <div className="card" style={{ borderColor: "rgba(251,191,36,0.35)" }}>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <strong>Pending Offline Queue ({offlineQueue.length})</strong>
                  <button className="btn btn-warn btn-sm" onClick={() => void syncAll()} disabled={syncing || !online}>Retry Sync</button>
                </div>
                {offlineQueue.map((q) => (
                  <div key={q.clientUuid} className="list-row">
                    <div className="row" style={{ gap: 10 }}>
                      <OfflineThumb blob={q.photoBlob} />
                      <div>
                        <strong style={{ textTransform: "capitalize" }}>{HABITAT_EMOJI[q.habitat]} {q.habitat}</strong>
                        <div className="muted">{Math.round(q.photoBlob.size / 1024)} KB · {q.lat.toFixed(4)}, {q.lng.toFixed(4)} {q.lastError ? `· ${q.lastError}` : ""}</div>
                      </div>
                    </div>
                    <div className="row">
                      <span className="badge b-warn">Queued ({q.attempts})</span>
                      <button className="btn btn-bad btn-sm" onClick={() => removeOffline(q.clientUuid).then(refreshQueue)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="toolbar">
              <div className="chip-rail">
                {LOG_FILTERS.map((f) => (
                  <button key={f} className={`chip ${logFilter === f ? "active" : ""}`} onClick={() => setLogFilter(f)}>
                    {f === "all" ? "All" : statusMeta(f).label}
                  </button>
                ))}
              </div>
              <input className="search-input" type="search" placeholder="Search species or habitat..." value={logSearch} onChange={(e) => setLogSearch(e.target.value)} />
            </div>

            {!filteredLog.length ? (
              <div className="empty-state">
                <div className="dropzone-icon"><Icon name="camera" size={24} /></div>
                <h3>{myList.length ? "No matches for your filter" : "Your field log is empty"}</h3>
                <p>{myList.length ? "Try clearing your search or status filter." : "Snap your first bird, butterfly, or plant sighting to watch AI triage run live."}</p>
                {!myList.length && <button className="btn btn-primary" onClick={() => setTab("capture")}>Capture First Sighting</button>}
              </div>
            ) : (
              <div className="sightings-grid">
                {filteredLog.map((s) => {
                  const st = statusMeta(String(s.status));
                  const pct = s.ai_confidence ? Math.round(Number(s.ai_confidence) * 100) : null;
                  const title = String(s.confirmed_common || s.ai_common || "Pending identification");
                  const sci = String(s.confirmed_scientific || s.ai_scientific || "");
                  return (
                    <button type="button" key={String(s.id)} className="s-card" onClick={() => setSelectedSighting(s)}>
                      <div className="s-card-media">
                        {s.thumbUrl ? <img src={String(s.thumbUrl)} alt={title} loading="lazy" /> : null}
                        <div className="s-card-top">
                          <span className={st.cls}>{st.label}</span>
                          {pct !== null && <span className="badge b-glass mono">AI {pct}%</span>}
                        </div>
                      </div>
                      <div className="s-card-body">
                        <h3 className="s-card-title">{title}</h3>
                        {sci && <div className="s-card-sci">{sci}</div>}
                        {pct !== null && (
                          <div className="conf-bar">
                            <div className={confClass(pct)} style={{ width: `${pct}%` }} />
                          </div>
                        )}
                        <div className="s-card-meta">
                          <span style={{ textTransform: "capitalize" }}>{HABITAT_EMOJI[String(s.habitat)] || "📍"} {String(s.habitat)}</span>
                          <span className="mono">{new Date(String(s.observed_at)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* MAP */}
        {tab === "map" && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">PostGIS Spatial Explorer</span>
                <h2>Biodiversity Map</h2>
                <p>Green pins show exact verified coordinates. Yellow pins indicate sensitive species snapped to a ~1.6 km grid publicly.</p>
              </div>
              <span className="badge b-ok">{mapPoints.length} verified</span>
            </div>
            <div className="chip-rail" style={{ marginBottom: 12 }}>
              {TAXONS.map((t) => (
                <button key={t} className={`chip ${mapTaxon === t ? "active" : ""}`} onClick={() => setMapTaxon(t)}>{t}</button>
              ))}
            </div>
            <div className="map-layout">
              <MapCanvas points={mapPoints} focusId={focusPinId} />
              <div className="card map-side" style={{ marginBottom: 0 }}>
                <strong style={{ display: "block", marginBottom: 8 }}>Recent Pins</strong>
                {!mapPoints.length && <div className="muted">Verify sightings in Review to populate the public map.</div>}
                {mapPoints.slice(0, 20).map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className={`map-item ${focusPinId === p.id ? "active" : ""}`}
                    onClick={() => setFocusPinId(p.id)}
                  >
                    {p.thumbUrl ? <img src={p.thumbUrl} alt="" /> : <div style={{ width: 44, height: 44, borderRadius: 9, background: "#071410" }} />}
                    <div style={{ minWidth: 0, textAlign: "left" }}>
                      <div style={{ fontWeight: 600, fontSize: "0.86rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.commonName}</div>
                      <div className="faint" style={{ fontStyle: "italic" }}>{p.scientificName}</div>
                      <div className="faint">{p.taxonGroup} {p.fuzzed ? "· approx." : ""}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* REVIEW QUEUE */}
        {tab === "review" && canReview && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">Human-in-the-Loop Verification</span>
                <h2>Review Queue ({reviewQueue.length})</h2>
                <p>Confirm AI identifications, override species details, or request a clearer photo before publishing to the PBR.</p>
              </div>
            </div>

            {!reviewQueue.length ? (
              <div className="empty-state">
                <div className="dropzone-icon"><Icon name="check" size={24} /></div>
                <h3>Inbox zero</h3>
                <p>All sightings have been verified or triaged. New uploads will appear here automatically.</p>
              </div>
            ) : (
              reviewQueue.map((item) => {
                const id = String(item.id);
                const st = statusMeta(String(item.status));
                const draft = overrideDraft[id] || { common: "", sci: "", bn: "", taxon: String(item.ai_taxon || "bird") };
                const traits = Array.isArray(item.ai_traits) ? (item.ai_traits as string[]) : [];
                const dupes = Array.isArray(item.duplicates) ? (item.duplicates as { sightingId: string; status: string; commonName: string; distance: number }[]) : [];
                const pct = item.ai_confidence ? Math.round(Number(item.ai_confidence) * 100) : null;
                const acQuery = (draft.common || draft.sci).trim().toLowerCase();
                const acMatches = acQuery.length >= 2
                  ? speciesCatalog
                      .filter((sp) => `${sp.common_name} ${sp.scientific_name} ${sp.local_name_bn}`.toLowerCase().includes(acQuery))
                      .slice(0, 5)
                  : [];
                return (
                  <article key={id} className="review-card">
                    <div>
                      {item.photoUrl ? (
                        <div
                          className="photo-zoom-wrap"
                          onClick={() =>
                            setLightbox({
                              src: String(item.photoUrl),
                              title: String(item.ai_common || "Sighting Photo"),
                              subtitle: String(item.ai_scientific || ""),
                            })
                          }
                        >
                          <img className="review-photo" src={String(item.photoUrl)} alt="" />
                          <span className="photo-zoom-hint">Tap to zoom</span>
                        </div>
                      ) : (
                        <div className="review-photo" />
                      )}
                      <div className="faint mono" style={{ marginTop: 8 }}>
                        {Number(item.lat).toFixed(4)}, {Number(item.lng).toFixed(4)}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                        <div>
                          <div style={{ fontSize: "1.2rem", fontWeight: 700, letterSpacing: "-0.02em" }}>
                            {String(item.ai_common || "No AI Identification")}
                          </div>
                          <div className="muted">
                            <em>{String(item.ai_scientific || "Manual ID needed")}</em>
                            {item.ai_bn ? ` · ${String(item.ai_bn)}` : ""}
                          </div>
                        </div>
                        <span className={st.cls}>{st.label}</span>
                      </div>

                      {dupes.length > 0 && (
                        <div className="row" style={{ gap: 6 }}>
                          <span className="badge b-warn">
                            Possible duplicate of {dupes[0].commonName} (dHash Δ{dupes[0].distance})
                          </span>
                        </div>
                      )}

                      {pct !== null && (
                        <div>
                          <div className="row" style={{ justifyContent: "space-between", fontSize: "0.78rem" }}>
                            <span className="muted">AI Confidence ({String(item.ai_taxon || "other")})</span>
                            <span className="mono" style={{ color: pct >= 85 ? "var(--accent)" : "var(--warn)" }}>{pct}%</span>
                          </div>
                          <div className="conf-bar"><div className={confClass(pct)} style={{ width: `${pct}%` }} /></div>
                        </div>
                      )}

                      <div className="row">
                        <span className="badge">{HABITAT_EMOJI[String(item.habitat)] || "📍"} {String(item.habitat)}</span>
                        <span className="badge">By {String(item.observer_name)}</span>
                        {item.ai_status ? <span className="badge b-info">{String(item.ai_status)}</span> : null}
                        {item.gateway_audit_hash ? <span className="badge mono" title={String(item.gateway_audit_hash)}>audit {String(item.gateway_audit_hash).slice(0, 8)}…</span> : null}
                      </div>

                      {traits.length > 0 && (
                        <div className="chips">
                          {traits.map((t) => (
                            <span
                              key={t}
                              className={t.startsWith("Check:") ? "trait-note" : "badge"}
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}

                      {Array.isArray(item.ai_alternatives) && item.ai_alternatives.length > 0 && (
                        <div className="row" style={{ gap: 6 }}>
                          <span className="faint" style={{ marginRight: 2 }}>Alternatives:</span>
                          {(item.ai_alternatives as { common_name: string; scientific_name: string; confidence: number }[]).map((alt) => (
                            <button
                              key={`${alt.scientific_name}-${alt.common_name}`}
                              type="button"
                              className="chip"
                              style={{ minHeight: 30, padding: "4px 10px", fontSize: "0.74rem" }}
                              onClick={() =>
                                setOverrideDraft((p) => ({
                                  ...p,
                                  [id]: {
                                    common: alt.common_name,
                                    sci: alt.scientific_name,
                                    taxon: String(item.ai_taxon || "other"),
                                  },
                                }))
                              }
                              title={`Fill override with ${alt.scientific_name}`}
                            >
                              {alt.common_name} <span className="mono faint">{Math.round(Number(alt.confidence) * 100)}%</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {Boolean(item.notes) && (
                        <div className="muted" style={{ fontSize: "0.82rem", padding: "8px 10px", borderRadius: 10, background: "rgba(5,14,11,0.55)", border: "1px solid var(--border)" }}>
                          &ldquo;{String(item.notes)}&rdquo;
                        </div>
                      )}

                      <div className="grid-2-stack" style={{ marginTop: 4 }}>
                        <input placeholder="Override common name" value={draft.common} onChange={(e) => setOverrideDraft((p) => ({ ...p, [id]: { ...draft, common: e.target.value } }))} />
                        <input placeholder="Override scientific name" value={draft.sci} onChange={(e) => setOverrideDraft((p) => ({ ...p, [id]: { ...draft, sci: e.target.value } }))} />
                      </div>
                      {acMatches.length > 0 && (
                        <div className="ac-list">
                          {acMatches.map((sp) => (
                            <button
                              key={sp.id}
                              type="button"
                              className="ac-item"
                              onClick={() =>
                                setOverrideDraft((p) => ({
                                  ...p,
                                  [id]: { common: sp.common_name, sci: sp.scientific_name, bn: sp.local_name_bn, taxon: sp.taxon_group },
                                }))
                              }
                            >
                              <span><strong>{sp.common_name}</strong>{sp.local_name_bn ? ` · ${sp.local_name_bn}` : ""}</span>
                              <span className="faint">{sp.scientific_name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="review-actions">
                        {Boolean(item.ai_common) && (
                          <button className="btn btn-primary" onClick={() => void handleReview(id, "confirm")}>
                            <Icon name="check" size={14} /> Confirm AI
                          </button>
                        )}
                        <button className="btn" onClick={() => void handleReview(id, "override")}>Save Override</button>
                        <button
                          className="btn btn-ghost"
                          disabled={Boolean(reidentifying[id])}
                          onClick={() => void handleReidentify(id)}
                          title="Re-run AI vision bypassing gateway cache"
                        >
                          <Icon name="spark" size={14} /> {reidentifying[id] ? "Queuing..." : "Re-run AI"}
                        </button>
                        <button className="btn btn-warn" onClick={() => void handleReview(id, "needs_photo")}>Needs Photo</button>
                        <button className="btn btn-bad" onClick={() => void handleReview(id, "reject")}>Reject</button>
                        {isCoord && (
                          confirmDeleteId === id ? (
                            <>
                              <button className="btn btn-bad" disabled={deletingId === id} onClick={() => void handleDelete(id)}>
                                {deletingId === id ? "Deleting..." : "Confirm Delete"}
                              </button>
                              <button className="btn btn-ghost" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                            </>
                          ) : (
                            <button className="btn btn-ghost" style={{ color: "var(--bad)" }} onClick={() => setConfirmDeleteId(id)}>
                              Delete
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </>
        )}

        {/* PBR */}
        {tab === "pbr" && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">People&apos;s Biodiversity Register</span>
                <h2>Register Summary &amp; Exports</h2>
                <p>Structured, verified biodiversity records ready for documentation and reporting.</p>
              </div>
              <div className="export-bar no-print">
                <a className="btn btn-primary btn-sm" href="/api/pbr/export?format=csv"><Icon name="download" size={14} /> CSV</a>
                <a className="btn btn-sm" href="/api/pbr/export?format=json"><Icon name="download" size={14} /> JSON</a>
                <button className="btn btn-sm" onClick={() => window.print()}>Print</button>
              </div>
            </div>

            {pbr && (
              <>
                <div className="grid-kpi">
                  <div className="kpi"><div className="lbl">Verified Sightings</div><div className="val" style={{ color: "var(--accent)" }}>{pbr.totals.verified}</div></div>
                  <div className="kpi"><div className="lbl">Unique Species</div><div className="val">{pbr.totals.unique_species}</div></div>
                  <div className="kpi"><div className="lbl">Pending Review</div><div className="val" style={{ color: "var(--warn)" }}>{pbr.totals.pending_review}</div></div>
                  <div className="kpi"><div className="lbl">AI Calls / Spend</div><div className="val">{pbr.ai.calls}</div><div className="sub mono">${Number(pbr.ai.total_cost_usd).toFixed(5)} · avg {pbr.ai.avg_latency_ms}ms</div></div>
                </div>

                <div className="grid-2-stack">
                  <div className="card">
                    <h2 style={{ margin: "0 0 14px", fontSize: "1rem" }}>Distribution by Taxon</h2>
                    {!pbr.byTaxon.length && <div className="muted">Verify sightings to populate taxon breakdown.</div>}
                    {pbr.byTaxon.map((t) => (
                      <div key={t.taxon_group} className="bar-row">
                        <div className="bar-head"><span>{t.taxon_group}</span><span className="mono">{t.count}</span></div>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${(t.count / maxTaxonCount) * 100}%` }} /></div>
                      </div>
                    ))}
                  </div>
                  <div className="card">
                    <h2 style={{ margin: "0 0 14px", fontSize: "1rem" }}>Distribution by Habitat</h2>
                    {!pbr.byHabitat.length && <div className="muted">Verify sightings to populate habitat breakdown.</div>}
                    {pbr.byHabitat.map((h) => (
                      <div key={h.habitat} className="bar-row">
                        <div className="bar-head"><span>{HABITAT_EMOJI[h.habitat] || "📍"} {h.habitat}</span><span className="mono">{h.count}</span></div>
                        <div className="bar-track"><div className="bar-fill alt" style={{ width: `${(h.count / maxHabitatCount) * 100}%` }} /></div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* AI Accuracy & Eval Dashboard */}
                {pbr.eval && (
                  <div className="card">
                    <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
                      <div>
                        <span className="eyebrow" style={{ marginBottom: 2 }}>Model Evaluation Loop</span>
                        <h2 style={{ margin: 0, fontSize: "1.08rem" }}>AI Accuracy &amp; Telemetry</h2>
                      </div>
                      <span className="badge b-info mono">
                        Top-1: {pbr.eval.top1AccuracyPct !== null ? `${pbr.eval.top1AccuracyPct}%` : "n/a"}
                      </span>
                    </div>

                    <div className="grid-kpi" style={{ marginBottom: 14 }}>
                      <div className="kpi">
                        <div className="lbl">Top-1 Accuracy</div>
                        <div className="val" style={{ color: "var(--accent)" }}>
                          {pbr.eval.top1AccuracyPct !== null ? `${pbr.eval.top1AccuracyPct}%` : "—"}
                        </div>
                        <div className="sub">{pbr.eval.reviewed} reviewed preds</div>
                      </div>
                      <div className="kpi">
                        <div className="lbl">Confirmed AI</div>
                        <div className="val">{pbr.eval.confirmed}</div>
                      </div>
                      <div className="kpi">
                        <div className="lbl">Human Overrides</div>
                        <div className="val" style={{ color: pbr.eval.overridden > 0 ? "var(--warn)" : "var(--text)" }}>{pbr.eval.overridden}</div>
                      </div>
                      <div className="kpi">
                        <div className="lbl">Avg Latency</div>
                        <div className="val mono">{pbr.ai.avg_latency_ms}ms</div>
                        <div className="sub mono">${Number(pbr.ai.total_cost_usd).toFixed(5)} total</div>
                      </div>
                    </div>

                    <div className="grid-2-stack">
                      <div>
                        <strong style={{ display: "block", marginBottom: 8, fontSize: "0.86rem" }}>Per-Taxon Performance</strong>
                        <div className="table-scroll">
                          <table className="eval-table">
                            <thead>
                              <tr><th>Taxon</th><th>Calls</th><th>Acc</th><th>Avg</th><th>Cost</th></tr>
                            </thead>
                            <tbody>
                              {!pbr.eval.byTaxon.length && (
                                <tr><td colSpan={5} className="muted">No AI predictions logged yet.</td></tr>
                              )}
                              {pbr.eval.byTaxon.map((row) => {
                                const rev = row.confirmed + row.overridden;
                                const acc = rev > 0 ? `${Math.round((row.confirmed / rev) * 100)}%` : "—";
                                return (
                                  <tr key={row.taxon_group}>
                                    <td style={{ textTransform: "capitalize" }}>{row.taxon_group}</td>
                                    <td className="mono">{row.calls}</td>
                                    <td className="mono">{acc}</td>
                                    <td className="mono">{row.avg_latency_ms}ms</td>
                                    <td className="mono">${Number(row.total_cost_usd).toFixed(4)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                      <div>
                        <strong style={{ display: "block", marginBottom: 8, fontSize: "0.86rem" }}>Confusion Pairs (Overrides)</strong>
                        {!pbr.eval.confusionPairs.length ? (
                          <div className="muted">Zero AI overrides recorded yet — every reviewed prediction matched human verification.</div>
                        ) : (
                          <div className="table-scroll">
                            <table className="eval-table">
                              <thead><tr><th>AI Suggested</th><th>Verified As</th><th>#</th></tr></thead>
                              <tbody>
                                {pbr.eval.confusionPairs.map((cp) => (
                                  <tr key={`${cp.ai_common}__${cp.verified_common}`}>
                                    <td>{cp.ai_common}</td>
                                    <td style={{ color: "var(--accent-bright)" }}>{cp.verified_common}</td>
                                    <td className="mono">{cp.count}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* USERS */}
        {tab === "users" && isCoord && (
          <>
            <div className="page-head">
              <div>
                <span className="eyebrow">Coordinator Controls</span>
                <h2>Members &amp; Approvals</h2>
                <p>Approve volunteer accounts and assign reviewer or coordinator permissions.</p>
              </div>
            </div>
            <div className="card">
              {users.map((u) => (
                <div key={String(u.id)} className="list-row">
                  <div>
                    <div className="row">
                      <strong>{String(u.display_name)}</strong>
                      <span className={u.approved ? "badge b-ok" : "badge b-warn"}>{u.approved ? "approved" : "pending"}</span>
                    </div>
                    <div className="muted">{String(u.email)}</div>
                  </div>
                  <div className="row">
                    {!u.approved && (
                      <button className="btn btn-primary btn-sm" onClick={() => api.updateUser(String(u.id), { approved: true }).then(() => api.listUsers().then((r) => setUsers(r.users)))}>
                        Approve
                      </button>
                    )}
                    <select
                      style={{ width: "auto", padding: "6px 10px" }}
                      value={String(u.role)}
                      onChange={(e) => api.updateUser(String(u.id), { role: e.target.value }).then(() => api.listUsers().then((r) => setUsers(r.users)))}
                    >
                      <option value="contributor">contributor</option>
                      <option value="reviewer">reviewer</option>
                      <option value="coordinator">coordinator</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {selectedSighting && (() => {
        const s = selectedSighting;
        const sid = String(s.id);
        const canDeleteThis = isCoord || String(s.status) !== "VERIFIED";
        const st = statusMeta(String(s.status));
        const pct = s.ai_confidence ? Math.round(Number(s.ai_confidence) * 100) : null;
        const title = String(s.confirmed_common || s.ai_common || "Pending identification");
        const sci = String(s.confirmed_scientific || s.ai_scientific || "");
        return (
          <div className="sheet-backdrop" onClick={() => { setSelectedSighting(null); setConfirmDeleteId(null); }}>
            <div className="sheet-panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-grab" />
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                <span className={st.cls}>{st.label}</span>
                <button type="button" className="icon-btn" onClick={() => { setSelectedSighting(null); setConfirmDeleteId(null); }} aria-label="Close">
                  <Icon name="close" size={16} />
                </button>
              </div>
              {Boolean(s.thumbUrl) && (
                <div
                  className="photo-zoom-wrap"
                  onClick={() => setLightbox({ src: String(s.thumbUrl), title, subtitle: sci })}
                >
                  <img className="sheet-photo" src={String(s.thumbUrl)} alt={title} />
                  <span className="photo-zoom-hint">Tap to zoom</span>
                </div>
              )}
              <h3 style={{ margin: "0 0 2px", fontSize: "1.28rem", letterSpacing: "-0.02em" }}>{title}</h3>
              <div className="muted" style={{ fontStyle: "italic", marginBottom: 10 }}>
                {sci}{s.confirmed_bn ? ` · ${String(s.confirmed_bn)}` : ""}
              </div>
              {pct !== null && (
                <div style={{ marginBottom: 12 }}>
                  <div className="row" style={{ justifyContent: "space-between", fontSize: "0.78rem" }}>
                    <span className="muted">AI Confidence ({String(s.ai_taxon || "other")})</span>
                    <span className="mono" style={{ color: pct >= 85 ? "var(--accent)" : "var(--warn)" }}>{pct}%</span>
                  </div>
                  <div className="conf-bar"><div className={confClass(pct)} style={{ width: `${pct}%` }} /></div>
                </div>
              )}
              <div className="grid-2" style={{ gap: 8, marginBottom: 12 }}>
                <div className="kpi" style={{ padding: "10px 12px" }}>
                  <div className="lbl">Habitat</div>
                  <div style={{ fontWeight: 600, textTransform: "capitalize", marginTop: 2 }}>
                    {HABITAT_EMOJI[String(s.habitat)] || "📍"} {String(s.habitat)}
                  </div>
                </div>
                <div className="kpi" style={{ padding: "10px 12px" }}>
                  <div className="lbl">Observed</div>
                  <div className="mono" style={{ fontSize: "0.82rem", marginTop: 4 }}>
                    {new Date(String(s.observed_at)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </div>
                </div>
              </div>
              <div className="faint mono" style={{ marginBottom: s.notes ? 10 : 0 }}>
                {Number(s.lat).toFixed(5)}, {Number(s.lng).toFixed(5)}
                {s.is_sensitive ? " · fuzzed on public map" : ""}
              </div>
              {Boolean(s.notes) && (
                <div className="muted" style={{ padding: "10px 12px", borderRadius: 12, background: "rgba(5,14,11,0.65)", border: "1px solid var(--border)" }}>
                  {String(s.notes)}
                </div>
              )}
              {canDeleteThis && (
                <div className="row" style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)", justifyContent: "flex-end" }}>
                  {confirmDeleteId === sid ? (
                    <>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                      <button type="button" className="btn btn-bad btn-sm" disabled={deletingId === sid} onClick={() => void handleDelete(sid)}>
                        {deletingId === sid ? "Deleting..." : "Confirm Delete"}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-bad btn-sm" onClick={() => setConfirmDeleteId(sid)}>
                      Delete Sighting
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {guideOpen && (
        <div className="sheet-backdrop" onClick={() => setGuideOpen(false)}>
          <div className="sheet-panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grab" />
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "1.1rem" }}>Offline Species Guide</h3>
                <div className="faint">{speciesCatalog.length} cached Tarakeshwar / Bengal entries</div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setGuideOpen(false)} aria-label="Close">
                <Icon name="close" size={16} />
              </button>
            </div>
            <input
              type="search"
              placeholder="Search English, Bengali, or scientific name..."
              value={guideSearch}
              onChange={(e) => setGuideSearch(e.target.value)}
              style={{ marginBottom: 10 }}
            />
            <div style={{ maxHeight: "52dvh", overflowY: "auto" }}>
              {!filteredGuide.length && <div className="muted">No matching species in offline cache.</div>}
              {filteredGuide.map((sp) => (
                <div key={sp.id} className="list-row" style={{ padding: "9px 0" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>
                      {sp.common_name}{sp.local_name_bn ? ` · ${sp.local_name_bn}` : ""}
                    </div>
                    <div className="faint" style={{ fontStyle: "italic" }}>{sp.scientific_name}</div>
                  </div>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    <span className="badge" style={{ textTransform: "capitalize" }}>{sp.taxon_group}</span>
                    <span className={`badge ${sp.conservation_status === "LC" ? "b-ok" : "b-warn"}`}>{sp.conservation_status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <Lightbox
          src={lightbox.src}
          title={lightbox.title}
          subtitle={lightbox.subtitle}
          onClose={() => setLightbox(null)}
        />
      )}

      {liveToast && (
        <div className="live-toast" role="status" aria-live="polite">
          <span className="status-dot live" style={{ marginRight: 0 }} />
          <span>{liveToast}</span>
        </div>
      )}

      <nav className="mobile-nav" aria-label="Mobile Navigation">
        {navItems.map((n) => (
          <button key={n.id} className={tab === n.id ? "active" : ""} onClick={() => setTab(n.id)}>
            <Icon name={n.icon} size={19} />
            <span className="m-lbl">{n.shortLabel}</span>
            {n.badge ? <span className="m-badge">{n.badge}</span> : null}
          </button>
        ))}
      </nav>
    </>
  );
}
