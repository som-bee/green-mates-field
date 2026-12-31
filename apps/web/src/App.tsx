import L from "leaflet";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, type AuthUser, type MapPoint, syncSighting } from "./api";
import { compressPhoto } from "./compress";
import { enqueueOffline, listOfflineQueue, type QueuedSighting, removeOffline } from "./db";

type Tab = "capture" | "log" | "map" | "review" | "pbr" | "users";
const HABITATS = ["wetland", "agricultural", "orchard", "woodland", "pond", "roadside", "urban", "other"];
const TAXONS = ["all", "bird", "butterfly", "flora", "reptile", "mammal", "insect", "amphibian", "other"];

function statusBadge(s: string) {
  if (s === "VERIFIED") return "badge b-ok";
  if (s === "AI_SUGGESTED") return "badge b-info";
  if (s === "NEEDS_REVIEW" || s === "AI_PROCESSING" || s === "UPLOADED") return "badge b-warn";
  return "badge b-bad";
}

function MapCanvas({ points }: { points: MapPoint[] }) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    // Default centered on Tarakeshwar, West Bengal
    const map = L.map(elRef.current).setView([22.885, 88.015], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 18,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layerRef.current;
    if (!group) return;
    group.clearLayers();
    for (const p of points) {
      const marker = L.circleMarker([p.lat, p.lng], {
        radius: 8,
        color: p.fuzzed ? "#fbbf24" : "#34d399",
        fillColor: p.fuzzed ? "#fbbf24" : "#34d399",
        fillOpacity: 0.55,
        weight: 2,
      });
      marker.bindPopup(
        `<strong>${p.commonName}</strong><br/><em>${p.scientificName}</em>` +
          (p.localNameBn ? `<br/>${p.localNameBn}` : "") +
          `<br/><small>${p.taxonGroup} · ${p.habitat}${p.fuzzed ? " · approx. location" : ""}</small>`
      );
      marker.addTo(group);
    }
  }, [points]);

  return <div ref={elRef} className="map-box" />;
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

  const [tab, setTab] = useState<Tab>("capture");
  const [online, setOnline] = useState(navigator.onLine);
  const [offlineQueue, setOfflineQueue] = useState<QueuedSighting[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Capture form
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [lat, setLat] = useState<string>("22.8850");
  const [lng, setLng] = useState<string>("88.0150");
  const [gpsMsg, setGpsMsg] = useState("");
  const [habitat, setHabitat] = useState("wetland");
  const [notes, setNotes] = useState("");
  const [captureMsg, setCaptureMsg] = useState("");
  const [captureErr, setCaptureErr] = useState("");

  // Data tabs
  const [myList, setMyList] = useState<Record<string, unknown>[]>([]);
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);
  const [mapTaxon, setMapTaxon] = useState("all");
  const [reviewQueue, setReviewQueue] = useState<Record<string, unknown>[]>([]);
  const [overrideDraft, setOverrideDraft] = useState<Record<string, { common: string; sci: string; taxon: string }>>({});
  const [pbr, setPbr] = useState<Awaited<ReturnType<typeof api.pbrSummary>> | null>(null);
  const [users, setUsers] = useState<Record<string, unknown>[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshQueue = useCallback(async () => {
    setOfflineQueue(await listOfflineQueue());
  }, []);

  const syncAll = useCallback(async () => {
    if (!navigator.onLine || !user) return;
    const items = await listOfflineQueue();
    if (!items.length) return;
    setSyncing(true);
    try {
      for (const item of items) {
        try {
          await syncSighting(item);
          await removeOffline(item.clientUuid);
        } catch (err) {
          await enqueueOffline({
            ...item,
            attempts: item.attempts + 1,
            lastError: err instanceof Error ? err.message : String(err),
          });
        }
      }
      await refreshQueue();
      if (tab === "log") {
        const res = await api.mySightings();
        setMyList(res.sightings);
      }
    } finally {
      setSyncing(false);
    }
  }, [user, refreshQueue, tab]);

  useEffect(() => {
    api.me()
      .then((d) => setUser(d.user))
      .catch(() => {})
      .finally(() => setLoadingAuth(false));
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void syncAll();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [syncAll]);

  useEffect(() => {
    if (!user) return;
    if (tab === "log") api.mySightings().then((r) => setMyList(r.sightings)).catch(() => {});
    if (tab === "map") api.mapPoints(mapTaxon).then((r) => setMapPoints(r.points)).catch(() => {});
    if (tab === "review" && (user.role === "reviewer" || user.role === "coordinator")) {
      api.reviewQueue().then((r) => setReviewQueue(r.queue)).catch(() => {});
    }
    if (tab === "pbr") api.pbrSummary().then(setPbr).catch(() => {});
    if (tab === "users" && user.role === "coordinator") {
      api.listUsers().then((r) => setUsers(r.users)).catch(() => {});
    }
  }, [tab, user, mapTaxon]);

  const locate = () => {
    if (!navigator.geolocation) {
      setGpsMsg("Geolocation unavailable — enter manually.");
      return;
    }
    setGpsMsg("Getting GPS fix...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        setGpsMsg(`GPS locked (±${Math.round(pos.coords.accuracy)}m)`);
      },
      () => setGpsMsg("GPS denied — using manual pin.")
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
      } else {
        const res = await api.register(email, password, displayName);
        if (res.pendingApproval) {
          setAuthMsg(res.message || "Pending coordinator approval.");
          setAuthMode("login");
        } else if (res.user) {
          setUser(res.user);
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
    if (!photoFile) {
      setCaptureErr("Select or capture a photo first.");
      return;
    }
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
        observedAt: new Date().toISOString(),
        attempts: 0,
        lastError: null,
        createdAt: new Date().toISOString(),
      };
      await enqueueOffline(item);
      await refreshQueue();
      setPhotoFile(null);
      setPreviewUrl(null);
      setNotes("");
      if (navigator.onLine) {
        setCaptureMsg(`Saved (${Math.round(blob.size / 1024)} KB) — syncing to R2...`);
        await syncAll();
        setCaptureMsg("Sighting uploaded & queued for AI triage!");
      } else {
        setCaptureMsg("Saved offline! It will auto-sync when signal returns.");
      }
    } catch (err) {
      setCaptureErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReview = async (id: string, action: "confirm" | "override" | "needs_photo" | "reject") => {
    const draft = overrideDraft[id];
    const body: Record<string, unknown> = { action };
    if (action === "override") {
      if (!draft?.common || !draft?.sci) return;
      body.commonName = draft.common;
      body.scientificName = draft.sci;
      body.taxonGroup = draft.taxon || "other";
    }
    await api.submitReview(id, body);
    const r = await api.reviewQueue();
    setReviewQueue(r.queue);
  };

  if (loadingAuth) return <div className="app-shell muted">Loading Green Mates Field...</div>;

  if (!user) {
    return (
      <div className="app-shell" style={{ maxWidth: 420, marginTop: "8vh" }}>
        <div className="card">
          <div className="brand" style={{ marginBottom: 14 }}>
            <img src="/icon.svg" alt="" />
            <div>
              <h1>Green Mates Field</h1>
              <div className="sub">Offline-first PBR Sighting &amp; AI Triage</div>
            </div>
          </div>
          <div className="chips" style={{ marginBottom: 14 }}>
            <button type="button" className={`chip ${authMode === "login" ? "active" : ""}`} onClick={() => setAuthMode("login")}>Sign In</button>
            <button type="button" className={`chip ${authMode === "register" ? "active" : ""}`} onClick={() => setAuthMode("register")}>Request Access</button>
          </div>
          <form onSubmit={handleAuth}>
            {authMode === "register" && (
              <div className="field">
                <label>Display Name</label>
                <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your full name" />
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
            <button className="btn btn-primary" style={{ width: "100%" }} type="submit">
              {authMode === "login" ? "Sign In" : "Request Account"}
            </button>
            {authErr && <div className="err">{authErr}</div>}
            {authMsg && <div className="ok-msg">{authMsg}</div>}
          </form>
        </div>
      </div>
    );
  }

  const canReview = user.role === "reviewer" || user.role === "coordinator";
  const isCoord = user.role === "coordinator";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/icon.svg" alt="" />
          <div>
            <h1>Green Mates Field</h1>
            <div className="sub">{user.displayName} · {user.role}</div>
          </div>
        </div>
        <div className="row">
          <span className={online ? "badge b-ok" : "badge b-warn"}>{online ? "Online" : "Offline"}</span>
          {offlineQueue.length > 0 && (
            <button className="btn btn-warn btn-sm" onClick={() => void syncAll()} disabled={syncing || !online}>
              {syncing ? "Syncing..." : `Sync (${offlineQueue.length})`}
            </button>
          )}
          <button className="btn btn-sm" onClick={() => api.logout().then(() => setUser(null))}>Sign Out</button>
        </div>
      </header>

      {tab === "capture" && (
        <form className="card" onSubmit={handleSaveSighting}>
          <h2>Capture Sighting</h2>
          <div className="preview-box" onClick={() => fileInputRef.current?.click()}>
            {previewUrl ? (
              <img src={previewUrl} alt="Preview" />
            ) : (
              <div style={{ textAlign: "center", padding: 24 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Tap to take photo or pick from gallery</div>
                <div className="muted">Auto-compressed on device (~300 KB) · Works offline</div>
              </div>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setPhotoFile(f);
              setPreviewUrl(URL.createObjectURL(f));
              if (!gpsMsg) locate();
            }}
          />
          <div className="grid-2">
            <div className="field">
              <label>Latitude</label>
              <input value={lat} onChange={(e) => setLat(e.target.value)} required />
            </div>
            <div className="field">
              <label>Longitude</label>
              <input value={lng} onChange={(e) => setLng(e.target.value)} required />
            </div>
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <button type="button" className="btn btn-sm" onClick={locate}>Refresh GPS</button>
            <span className="muted">{gpsMsg || "Location rounded on public map for sensitive species."}</span>
          </div>
          <div className="field">
            <label>Habitat</label>
            <div className="chips">
              {HABITATS.map((h) => (
                <button type="button" key={h} className={`chip ${habitat === h ? "active" : ""}`} onClick={() => setHabitat(h)}>
                  {h}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Field Notes (optional)</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Behavior, flock size, perched on..." />
          </div>
          <button type="submit" className="btn btn-primary" style={{ width: "100%" }}>Save Sighting</button>
          {captureErr && <div className="err">{captureErr}</div>}
          {captureMsg && <div className="ok-msg">{captureMsg}</div>}
        </form>
      )}

      {tab === "log" && (
        <>
          {offlineQueue.length > 0 && (
            <div className="card">
              <h2>Pending Offline Queue ({offlineQueue.length})</h2>
              {offlineQueue.map((q) => (
                <div key={q.clientUuid} className="sighting-row">
                  <div style={{ flex: 1 }}>
                    <strong>{q.habitat}</strong> · <span className="muted">{Math.round(q.photoBlob.size / 1024)} KB</span>
                    <div className="muted">{q.lat.toFixed(4)}, {q.lng.toFixed(4)} {q.lastError ? `· ${q.lastError}` : ""}</div>
                  </div>
                  <span className="badge b-warn">Queued ({q.attempts})</span>
                </div>
              ))}
            </div>
          )}
          <div className="card">
            <h2>My Sightings</h2>
            {!myList.length && <div className="muted">No synced sightings yet.</div>}
            {myList.map((s) => (
              <div key={String(s.id)} className="sighting-row">
                {s.thumbUrl ? <img className="thumb" src={String(s.thumbUrl)} alt="" /> : <div className="thumb" />}
                <div style={{ flex: 1 }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{String(s.confirmed_common || s.ai_common || "Pending identification")}</strong>
                    <span className={statusBadge(String(s.status))}>{String(s.status)}</span>
                  </div>
                  <div className="muted">
                    <em>{String(s.confirmed_scientific || s.ai_scientific || "")}</em>
                    {s.ai_confidence ? ` · AI ${(Number(s.ai_confidence) * 100).toFixed(0)}%` : ""}
                  </div>
                  <div className="muted">{String(s.habitat)} · {new Date(String(s.observed_at)).toLocaleString("en-IN")}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === "map" && (
        <div className="card">
          <h2>Verified Biodiversity Map</h2>
          <div className="chips" style={{ marginBottom: 10 }}>
            {TAXONS.map((t) => (
              <button key={t} className={`chip ${mapTaxon === t ? "active" : ""}`} onClick={() => setMapTaxon(t)}>
                {t}
              </button>
            ))}
          </div>
          <MapCanvas points={mapPoints} />
          <div className="muted" style={{ marginTop: 8 }}>
            Showing {mapPoints.length} verified sighting(s). Yellow pins denote sensitive species snapped to a ~1.6 km grid publicly.
          </div>
        </div>
      )}

      {tab === "review" && canReview && (
        <div className="card">
          <h2>Human Review Queue ({reviewQueue.length})</h2>
          {!reviewQueue.length && <div className="muted">Inbox clear — nothing pending review.</div>}
          {reviewQueue.map((item) => {
            const id = String(item.id);
            const draft = overrideDraft[id] || { common: "", sci: "", taxon: String(item.ai_taxon || "bird") };
            const traits = Array.isArray(item.ai_traits) ? (item.ai_traits as string[]) : [];
            return (
              <div key={id} className="card" style={{ background: "#091712" }}>
                <div className="row" style={{ alignItems: "flex-start" }}>
                  {Boolean(item.photoUrl) && <img className="thumb" style={{ width: 96, height: 96 }} src={String(item.photoUrl)} alt="" />}
                  <div style={{ flex: 1 }}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong>{String(item.ai_common || "No AI ID")}</strong>
                      <span className={statusBadge(String(item.status))}>{String(item.status)}</span>
                    </div>
                    <div className="muted">
                      <em>{String(item.ai_scientific || "")}</em>
                      {item.ai_confidence ? ` · ${(Number(item.ai_confidence) * 100).toFixed(0)}% confidence` : ""}
                    </div>
                    <div className="muted">{String(item.observer_name)} · {String(item.habitat)} · {Number(item.lat).toFixed(4)}, {Number(item.lng).toFixed(4)}</div>
                    {traits.length > 0 && <div className="muted" style={{ marginTop: 4 }}>Traits: {traits.join(", ")}</div>}
                  </div>
                </div>
                <div className="grid-2" style={{ marginTop: 10 }}>
                  <input placeholder="Override common name" value={draft.common} onChange={(e) => setOverrideDraft((p) => ({ ...p, [id]: { ...draft, common: e.target.value } }))} />
                  <input placeholder="Override scientific name" value={draft.sci} onChange={(e) => setOverrideDraft((p) => ({ ...p, [id]: { ...draft, sci: e.target.value } }))} />
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  {Boolean(item.ai_common) && <button className="btn btn-primary btn-sm" onClick={() => void handleReview(id, "confirm")}>Confirm AI</button>}
                  <button className="btn btn-sm" onClick={() => void handleReview(id, "override")}>Save Override</button>
                  <button className="btn btn-warn btn-sm" onClick={() => void handleReview(id, "needs_photo")}>Needs Photo</button>
                  <button className="btn btn-bad btn-sm" onClick={() => void handleReview(id, "reject")}>Reject</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "pbr" && (
        <div className="card">
          <h2>People's Biodiversity Register (PBR)</h2>
          {pbr && (
            <>
              <div className="grid-kpi">
                <div className="kpi"><div className="lbl">Verified</div><div className="val">{pbr.totals.verified}</div></div>
                <div className="kpi"><div className="lbl">Unique Species</div><div className="val">{pbr.totals.unique_species}</div></div>
                <div className="kpi"><div className="lbl">Pending Review</div><div className="val">{pbr.totals.pending_review}</div></div>
                <div className="kpi"><div className="lbl">AI Calls / Cost</div><div className="val">{pbr.ai.calls}</div><div className="muted">${Number(pbr.ai.total_cost_usd).toFixed(4)}</div></div>
              </div>
              <div className="row" style={{ marginBottom: 14 }}>
                <a className="btn btn-primary btn-sm" href="/api/pbr/export?format=csv">Export CSV</a>
                <a className="btn btn-sm" href="/api/pbr/export?format=json">Export JSON</a>
              </div>
              <div className="grid-2">
                <div>
                  <strong>By Taxon</strong>
                  {pbr.byTaxon.map((t) => <div key={t.taxon_group} className="muted">{t.taxon_group}: {t.count}</div>)}
                </div>
                <div>
                  <strong>By Habitat</strong>
                  {pbr.byHabitat.map((h) => <div key={h.habitat} className="muted">{h.habitat}: {h.count}</div>)}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "users" && isCoord && (
        <div className="card">
          <h2>Coordinator — Users &amp; Approvals</h2>
          {users.map((u) => (
            <div key={String(u.id)} className="sighting-row" style={{ alignItems: "center" }}>
              <div style={{ flex: 1 }}>
                <strong>{String(u.display_name)}</strong> <span className={u.approved ? "badge b-ok" : "badge b-warn"}>{u.approved ? "approved" : "pending"}</span>
                <div className="muted">{String(u.email)} · {String(u.role)}</div>
              </div>
              <div className="row">
                {!u.approved && (
                  <button className="btn btn-primary btn-sm" onClick={() => api.updateUser(String(u.id), { approved: true }).then(() => api.listUsers().then((r) => setUsers(r.users)))}>
                    Approve
                  </button>
                )}
                <select
                  style={{ width: "auto", padding: "5px 8px" }}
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
      )}

      <nav className="nav-tabs">
        <button className={tab === "capture" ? "active" : ""} onClick={() => setTab("capture")}>Capture</button>
        <button className={tab === "log" ? "active" : ""} onClick={() => setTab("log")}>My Log{offlineQueue.length ? ` (${offlineQueue.length})` : ""}</button>
        <button className={tab === "map" ? "active" : ""} onClick={() => setTab("map")}>Map</button>
        {canReview && <button className={tab === "review" ? "active" : ""} onClick={() => setTab("review")}>Review</button>}
        <button className={tab === "pbr" ? "active" : ""} onClick={() => setTab("pbr")}>PBR</button>
        {isCoord && <button className={tab === "users" ? "active" : ""} onClick={() => setTab("users")}>Users</button>}
      </nav>
    </div>
  );
}
