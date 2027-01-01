import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, type AuthUser, HttpError, type MapPoint, syncSighting } from "./api";
import { compressPhoto } from "./compress";
import { AuthView } from "./components/AuthView";
import { CaptureView } from "./components/CaptureView";
import { LogView } from "./components/LogView";
import { MapView } from "./components/MapView";
import { SightingDetailSheet, SpeciesGuideSheet } from "./components/Overlays";
import { PbrView } from "./components/PbrView";
import { ReviewView } from "./components/ReviewView";
import { UsersView } from "./components/UsersView";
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
import { AranyaMark, Icon } from "./icons";
import { Lightbox } from "./Lightbox";
import { type LightboxState, type OverrideDraft, statusMeta, type Tab, type ThemeMode } from "./types";

const CACHED_USER_KEY = "gmf_cached_user_v1";
const CACHED_LOG_KEY = "gmf_cached_log_v1";
const THEME_KEY = "aranya_theme_v1";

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
function readTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch { return "dark"; }
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(readTheme);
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

  // Capture state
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

  // Data state
  const [myList, setMyList] = useState<Record<string, unknown>[]>([]);
  const [loadingLog, setLoadingLog] = useState(true);
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [mapTaxon, setMapTaxon] = useState("all");
  const [reviewQueue, setReviewQueue] = useState<Record<string, unknown>[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [pbr, setPbr] = useState<Awaited<ReturnType<typeof api.pbrSummary>> | null>(null);
  const [users, setUsers] = useState<Record<string, unknown>[]>([]);
  const [speciesCatalog, setSpeciesCatalog] = useState<CachedSpecies[]>([]);

  // Overlays & live state
  const [selectedSighting, setSelectedSighting] = useState<Record<string, unknown> | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideSearch, setGuideSearch] = useState("");
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [reidentifying, setReidentifying] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveToast, setLiveToast] = useState<string | null>(null);

  const tabRef = useRef<Tab>(tab);
  const mapTaxonRef = useRef(mapTaxon);
  useEffect(() => {
    tabRef.current = tab;
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [tab]);
  useEffect(() => {
    mapTaxonRef.current = mapTaxon;
  }, [mapTaxon]);

  // Apply theme to <html> + <meta name="theme-color"> + localStorage
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f4f0e7" : "#0b110f");
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }, [theme]);

  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  const refreshQueue = useCallback(async () => setOfflineQueue(await listOfflineQueue()), []);

  const showToast = useCallback((msg: string) => {
    setLiveToast(msg);
    setTimeout(() => setLiveToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const refreshMyData = useCallback(async (u: AuthUser | null) => {
    if (!u) return;
    api.mySightings()
      .then((r) => { setMyList(r.sightings); writeCachedLog(r.sightings); })
      .catch(() => {})
      .finally(() => setLoadingLog(false));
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
    const cachedUser = readCachedUser();
    const cachedLog = readCachedLog();
    if (cachedLog.length) {
      setMyList(cachedLog);
      setLoadingLog(false);
    }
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
        if (err instanceof HttpError && err.status === 401) {
          setUser(null);
          writeCachedUser(null);
        }
      })
      .finally(() => {
        setLoadingAuth(false);
        setLoadingLog(false);
      });
    void refreshQueue();
    void listCachedSpecies().then((s) => { if (s.length) setSpeciesCatalog(s); }).catch(() => {});
  }, [refreshQueue, refreshMyData]);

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

  // Real-time SSE updates backed by Postgres LISTEN/NOTIFY
  useEffect(() => {
    if (!user || !online || typeof EventSource === "undefined") {
      setLiveConnected(false);
      return;
    }
    const es = new EventSource("/api/events", { withCredentials: true });
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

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
          showToast(ev.mine ? `Sighting updated: ${statusMeta(ev.status).label}` : `Queue: ${statusMeta(ev.status).label}`);
        }
      } catch {}
    });
    es.onerror = () => setLiveConnected(false);

    return () => {
      setLiveConnected(false);
      if (refreshTimer) clearTimeout(refreshTimer);
      es.close();
    };
  }, [user, online, showToast]);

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

  useEffect(() => {
    if (!selectedSighting && !guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedSighting(null);
        setGuideOpen(false);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSighting, guideOpen]);

  const pickPhoto = useCallback((f?: File) => {
    if (!f) return;
    setPreviewUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(f); });
    setPhotoFile(f);
    setPhotoMeta(`${(f.size / (1024 * 1024)).toFixed(2)} MB`);
    setCapturedAt(null);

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

  const locate = () => {
    if (!navigator.geolocation) { setGpsMsg("Unavailable"); return; }
    setGpsMsg("Acquiring GPS...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        setGpsMsg(`Locked ±${Math.round(pos.coords.accuracy)}m`);
      },
      () => setGpsMsg("Blocked — manual coords")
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
        if (res.pendingApproval) {
          setAuthMsg(res.message || "Pending coordinator approval.");
          setAuthMode("login");
        } else if (res.user) {
          setUser(res.user);
          writeCachedUser(res.user);
          void refreshMyData(res.user);
        }
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveSighting = async (e: React.FormEvent) => {
    e.preventDefault();
    setCaptureErr("");
    setCaptureMsg("");
    if (!photoFile) { setCaptureErr("Choose or capture a photo first."); return; }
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
        setCaptureMsg(`Compressed to ${Math.round(blob.size / 1024)} KB — uploading...`);
        await syncAll();
        setCaptureMsg("Uploaded. AI triage is running live.");
      } else {
        setCaptureMsg("Saved offline — will auto-sync when signal returns.");
      }
    } catch (err) {
      setCaptureErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async (
    id: string,
    action: "confirm" | "override" | "needs_photo" | "reject",
    draft?: OverrideDraft
  ) => {
    const body: Record<string, unknown> = { action };
    if (action === "override") {
      if (!draft?.common.trim() || !draft?.sci.trim()) return;
      body.commonName = draft.common.trim();
      body.scientificName = draft.sci.trim();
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
      showToast(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  };

  if (loadingAuth) {
    return (
      <div className="splash">
        <AranyaMark size={60} />
        <div className="brand-wordmark-row" aria-label="Aranya">
          <span className="wordmark-bn" lang="bn">অরণ্য</span>
          <span className="wordmark-sep">·</span>
          <span className="wordmark-latin">Aranya</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        theme={theme}
        onToggleTheme={toggleTheme}
        authMode={authMode}
        setAuthMode={setAuthMode}
        displayName={displayName}
        setDisplayName={setDisplayName}
        email={email}
        setEmail={setEmail}
        password={password}
        setPassword={setPassword}
        authErr={authErr}
        authMsg={authMsg}
        onSubmit={handleAuth}
      />
    );
  }

  const canReview = user.role === "reviewer" || user.role === "coordinator";
  const isCoord = user.role === "coordinator";
  const desktopNav: { id: Tab; label: string; icon: string; badge?: number }[] = [
    { id: "capture", label: "Capture", icon: "camera" },
    { id: "log", label: "Log", icon: "log", badge: offlineQueue.length || undefined },
    { id: "map", label: "Map", icon: "map" },
    ...(canReview ? [{ id: "review" as Tab, label: "Review", icon: "review", badge: reviewCount || undefined }] : []),
    { id: "pbr", label: "PBR", icon: "pbr" },
    ...(isCoord ? [{ id: "users" as Tab, label: "Users", icon: "users" }] : []),
  ];

  return (
    <>
      <div className={`app-shell ${tab === "map" ? "shell-map" : ""}`}>
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark"><AranyaMark size={34} /></span>
            <div className="brand-text">
              <h1 className="brand-wordmark-row" aria-label="Aranya">
                <span className="wordmark-bn" lang="bn">অরণ্য</span>
                <span className="wordmark-sep" aria-hidden="true">·</span>
                <span className="wordmark-latin">Aranya</span>
              </h1>
              <div className="sub">
                {user.displayName} · <span style={{ textTransform: "capitalize" }}>{user.role}</span>
              </div>
            </div>
          </div>

          <nav className="desktop-nav" aria-label="Primary">
            {desktopNav.map((n) => (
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
              title={online ? (liveConnected ? "Online · Live SSE connected" : "Online · Connecting stream") : "Offline mode"}
            >
              <span className={`status-dot ${online ? (liveConnected ? "live" : "") : "off"}`} />
              <span className="net-label">{online ? (liveConnected ? "Live" : "Online") : "Offline"}</span>
            </span>

            {offlineQueue.length > 0 && (
              <button className="btn btn-warn btn-sm" onClick={() => void syncAll()} disabled={syncing || !online}>
                {syncing ? "Syncing..." : `Sync ${offlineQueue.length}`}
              </button>
            )}

            {isCoord && (
              <button
                className={`icon-btn mobile-only-btn ${tab === "users" ? "active" : ""}`}
                onClick={() => setTab("users")}
                title="Members"
                aria-label="Members"
              >
                <Icon name="users" size={15} />
              </button>
            )}

            <button
              className="icon-btn"
              onClick={toggleTheme}
              title={theme === "dark" ? "Herbarium Light" : "Field Archive Dark"}
              aria-label="Toggle theme"
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
            </button>

            <button
              className="icon-btn"
              onClick={() => {
                writeCachedUser(null);
                writeCachedLog([]);
                api.logout().finally(() => setUser(null));
              }}
              title="Sign Out"
              aria-label="Sign Out"
            >
              <Icon name="logout" size={15} />
            </button>
          </div>
        </header>

        {tab === "capture" && (
          <CaptureView
            online={online}
            previewUrl={previewUrl}
            photoMeta={photoMeta}
            capturedAt={capturedAt}
            lat={lat}
            lng={lng}
            setLat={setLat}
            setLng={setLng}
            gpsMsg={gpsMsg}
            habitat={habitat}
            setHabitat={setHabitat}
            notes={notes}
            setNotes={setNotes}
            saving={saving}
            captureErr={captureErr}
            captureMsg={captureMsg}
            speciesCount={speciesCatalog.length}
            onPickPhoto={pickPhoto}
            onLocate={locate}
            onOpenGuide={() => setGuideOpen(true)}
            onSubmit={handleSaveSighting}
          />
        )}

        {tab === "log" && (
          <LogView
            loading={loadingLog}
            myList={myList}
            offlineQueue={offlineQueue}
            online={online}
            syncing={syncing}
            onSyncAll={() => void syncAll()}
            onRemoveQueued={(id) => void removeOffline(id).then(refreshQueue)}
            onNewCapture={() => setTab("capture")}
            onSelect={(row) => setSelectedSighting(row)}
          />
        )}

        {tab === "map" && (
          <MapView theme={theme} points={mapPoints} taxon={mapTaxon} setTaxon={setMapTaxon} />
        )}

        {tab === "review" && canReview && (
          <ReviewView
            queue={reviewQueue}
            speciesCatalog={speciesCatalog}
            isCoord={isCoord}
            reidentifying={reidentifying}
            confirmDeleteId={confirmDeleteId}
            deletingId={deletingId}
            onSetConfirmDelete={setConfirmDeleteId}
            onReview={(id, action, draft) => void handleReview(id, action, draft)}
            onReidentify={(id) => void handleReidentify(id)}
            onDelete={(id) => void handleDelete(id)}
            onOpenLightbox={setLightbox}
          />
        )}

        {tab === "pbr" && <PbrView pbr={pbr} />}

        {tab === "users" && isCoord && (
          <UsersView
            users={users}
            onApprove={(id) =>
              void api.updateUser(id, { approved: true }).then(() => api.listUsers().then((r) => setUsers(r.users)))
            }
            onChangeRole={(id, role) =>
              void api.updateUser(id, { role }).then(() => api.listUsers().then((r) => setUsers(r.users)))
            }
          />
        )}
      </div>

      {selectedSighting && (
        <SightingDetailSheet
          sighting={selectedSighting}
          isCoord={isCoord}
          confirmDeleteId={confirmDeleteId}
          deletingId={deletingId}
          onSetConfirmDelete={setConfirmDeleteId}
          onDelete={(id) => void handleDelete(id)}
          onOpenLightbox={setLightbox}
          onClose={() => {
            setSelectedSighting(null);
            setConfirmDeleteId(null);
          }}
        />
      )}

      {guideOpen && (
        <SpeciesGuideSheet
          species={speciesCatalog}
          search={guideSearch}
          setSearch={setGuideSearch}
          onClose={() => setGuideOpen(false)}
        />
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
          <span className="status-dot live" />
          <span>{liveToast}</span>
        </div>
      )}

      {/* Symmetric 5-slot mobile dock with raised center Capture shutter */}
      <nav className="mobile-nav" aria-label="Mobile Navigation">
        <button className={tab === "log" ? "active" : ""} onClick={() => setTab("log")}>
          <Icon name="log" size={19} />
          <span className="m-lbl">Log</span>
          {offlineQueue.length > 0 && <span className="m-badge">{offlineQueue.length}</span>}
        </button>

        <button className={tab === "map" ? "active" : ""} onClick={() => setTab("map")}>
          <Icon name="map" size={19} />
          <span className="m-lbl">Map</span>
        </button>

        <button
          className={`dock-shutter ${tab === "capture" ? "active" : ""}`}
          onClick={() => setTab("capture")}
          aria-label="Capture Sighting"
        >
          <span className="shutter-ring">
            <Icon name="camera" size={22} />
          </span>
        </button>

        {canReview ? (
          <button className={tab === "review" ? "active" : ""} onClick={() => setTab("review")}>
            <Icon name="review" size={19} />
            <span className="m-lbl">Review</span>
            {reviewCount > 0 && <span className="m-badge">{reviewCount}</span>}
          </button>
        ) : (
          <button onClick={() => setGuideOpen(true)}>
            <Icon name="book" size={19} />
            <span className="m-lbl">Guide</span>
          </button>
        )}

        <button className={tab === "pbr" ? "active" : ""} onClick={() => setTab("pbr")}>
          <Icon name="pbr" size={19} />
          <span className="m-lbl">PBR</span>
        </button>
      </nav>
    </>
  );
}
