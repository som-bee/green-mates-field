import React, { useEffect, useMemo, useState } from "react";
import type { QueuedSighting } from "../db";
import { HabitatIcon, Icon } from "../icons";
import { confTone, formatShortDate, LOG_FILTERS, statusMeta, TAXONS } from "../types";

function OfflineThumb({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <img src={url} alt="" className="queue-thumb" /> : <div className="queue-thumb" />;
}

interface LogViewProps {
  loading: boolean;
  myList: Record<string, unknown>[];
  offlineQueue: QueuedSighting[];
  online: boolean;
  syncing: boolean;
  onSyncAll: () => void;
  onRemoveQueued: (clientUuid: string) => void;
  onNewCapture: () => void;
  onSelect: (row: Record<string, unknown>) => void;
}

export function LogView({
  loading,
  myList,
  offlineQueue,
  online,
  syncing,
  onSyncAll,
  onRemoveQueued,
  onNewCapture,
  onSelect,
}: LogViewProps) {
  const [logFilter, setLogFilter] = useState("all");
  const [taxonFilter, setTaxonFilter] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [density, setDensity] = useState<"grid" | "list">("grid");

  const stats = useMemo(() => {
    const verified = myList.filter((s) => s.status === "VERIFIED").length;
    const suggested = myList.filter((s) => s.status === "AI_SUGGESTED").length;
    const review = myList.filter((s) => s.status === "NEEDS_REVIEW").length;
    return { total: myList.length, verified, suggested, review };
  }, [myList]);

  const filtered = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return myList.filter((s) => {
      if (logFilter !== "all" && String(s.status) !== logFilter) return false;
      if (taxonFilter !== "all" && String(s.ai_taxon || "other") !== taxonFilter) return false;
      if (!q) return true;
      return `${s.confirmed_common || ""} ${s.ai_common || ""} ${s.confirmed_scientific || ""} ${s.ai_scientific || ""} ${s.confirmed_bn || ""} ${s.habitat || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [myList, logFilter, taxonFilter, logSearch]);

  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Personal Archive</span>
          <h2>Field Log</h2>
          <p className="desktop-only-copy">Newest uploads first, preserving authentic EXIF capture dates.</p>
        </div>
        <button className="btn btn-primary desktop-new-btn" onClick={onNewCapture}>
          <Icon name="camera" size={15} /> New Sighting
        </button>
      </div>

      {/* Compact editorial KPI strip — stays single-row/slim on mobile so real photos sit above the fold */}
      <div className="stats-strip">
        <div className="stat-item">
          <span className="stat-v">{stats.total}</span>
          <span className="stat-k">Logged</span>
        </div>
        <div className="stat-item">
          <span className="stat-v tone-ok">{stats.verified}</span>
          <span className="stat-k">Verified</span>
        </div>
        <div className="stat-item">
          <span className="stat-v tone-info">{stats.suggested}</span>
          <span className="stat-k">Suggested</span>
        </div>
        <div className="stat-item">
          <span className="stat-v tone-warn">{stats.review}</span>
          <span className="stat-k">In Review</span>
        </div>
      </div>

      {offlineQueue.length > 0 && (
        <div className="plate queue-plate">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="pill pill-warn">Offline Queue</span>
              <span className="muted mono">{offlineQueue.length} pending</span>
            </div>
            <button className="btn btn-warn btn-sm" onClick={onSyncAll} disabled={syncing || !online}>
              <Icon name="refresh" size={13} /> {syncing ? "Syncing..." : "Sync Now"}
            </button>
          </div>
          {offlineQueue.map((q) => (
            <div key={q.clientUuid} className="list-row">
              <div className="row" style={{ gap: 10, minWidth: 0 }}>
                <OfflineThumb blob={q.photoBlob} />
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <HabitatIcon habitat={q.habitat} size={13} />
                    <strong style={{ textTransform: "capitalize" }}>{q.habitat}</strong>
                  </div>
                  <div className="faint mono">
                    {Math.round(q.photoBlob.size / 1024)} KB · {q.lat.toFixed(4)}, {q.lng.toFixed(4)}
                    {q.lastError ? ` · ${q.lastError}` : ""}
                  </div>
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span className="pill pill-warn mono">#{q.attempts}</span>
                <button className="btn btn-bad btn-sm" onClick={() => onRemoveQueued(q.clientUuid)}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="toolbar">
        <div className="chip-rail">
          {LOG_FILTERS.map((f) => (
            <button
              key={f}
              className={`chip ${logFilter === f ? "active" : ""}`}
              onClick={() => setLogFilter(f)}
            >
              {f === "all" ? "All" : statusMeta(f).label}
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <div className="search-wrap">
            <Icon name="search" size={15} className="search-ico" />
            <input
              className="search-input"
              type="search"
              placeholder="Search species, Bengali name, habitat..."
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
            />
          </div>
          <div className="density-toggle" role="group" aria-label="View density">
            <button
              type="button"
              className={density === "grid" ? "active" : ""}
              onClick={() => setDensity("grid")}
              title="Specimen grid"
              aria-label="Grid view"
            >
              <Icon name="log" size={15} />
            </button>
            <button
              type="button"
              className={density === "list" ? "active" : ""}
              onClick={() => setDensity("list")}
              title="Compact list"
              aria-label="List view"
            >
              <Icon name="list" size={15} />
            </button>
          </div>
        </div>
      </div>

      <div className="chip-rail taxon-subrail">
        {TAXONS.map((t) => (
          <button
            key={t}
            className={`chip chip-subtle ${taxonFilter === t ? "active" : ""}`}
            onClick={() => setTaxonFilter(t)}
          >
            {t === "all" ? "All Taxa" : t}
          </button>
        ))}
      </div>

      {loading && myList.length === 0 ? (
        <div className="specimen-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="skeleton-card">
              <div className="skeleton-media shimmer" />
              <div className="skeleton-body">
                <div className="skeleton-line shimmer" style={{ width: "68%" }} />
                <div className="skeleton-line shimmer" style={{ width: "44%" }} />
              </div>
            </div>
          ))}
        </div>
      ) : !filtered.length ? (
        <div className="empty-plate">
          <div className="specimen-emblem">
            <Icon name="leaf" size={24} />
          </div>
          <h3>{myList.length ? "No matching specimens" : "Your archive begins with one sighting"}</h3>
          <p className="muted">
            {myList.length
              ? "Try clearing your search or switching status/taxon filters."
              : "Capture a bird, butterfly, reptile, or plant to watch AI triage run live."}
          </p>
          {!myList.length && (
            <button className="btn btn-primary" onClick={onNewCapture}>
              <Icon name="camera" size={15} /> Capture First Sighting
            </button>
          )}
        </div>
      ) : density === "list" ? (
        <div className="plate list-plate">
          {filtered.map((s) => {
            const st = statusMeta(String(s.status));
            const pct = s.ai_confidence ? Math.round(Number(s.ai_confidence) * 100) : null;
            const title = String(s.confirmed_common || s.ai_common || "Pending identification");
            const sci = String(s.confirmed_scientific || s.ai_scientific || "");
            return (
              <button type="button" key={String(s.id)} className="compact-row" onClick={() => onSelect(s)}>
                {s.thumbUrl ? (
                  <img src={String(s.thumbUrl)} alt={title} className="compact-thumb" loading="lazy" />
                ) : (
                  <div className="compact-thumb" />
                )}
                <div className="compact-main">
                  <div className="compact-title">{title}</div>
                  <div className="sci-line">
                    <em>{sci}</em>
                    {s.confirmed_bn ? <span className="bn-text"> · {String(s.confirmed_bn)}</span> : null}
                  </div>
                </div>
                <div className="compact-side">
                  <span className={st.cls}>{st.label}</span>
                  <span className="faint mono">{pct !== null ? `${pct}% · ` : ""}{formatShortDate(s.observed_at)}</span>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="specimen-grid">
          {filtered.map((s) => {
            const st = statusMeta(String(s.status));
            const pct = s.ai_confidence ? Math.round(Number(s.ai_confidence) * 100) : null;
            const title = String(s.confirmed_common || s.ai_common || "Pending identification");
            const sci = String(s.confirmed_scientific || s.ai_scientific || "");
            return (
              <button type="button" key={String(s.id)} className="specimen-card" onClick={() => onSelect(s)}>
                <div className="specimen-media">
                  {s.thumbUrl ? <img src={String(s.thumbUrl)} alt={title} loading="lazy" /> : null}
                  <div className="specimen-top">
                    <span className={`${st.cls} pill-overlay`}>{st.label}</span>
                    {pct !== null && <span className="pill pill-overlay mono">{pct}%</span>}
                  </div>
                </div>
                <div className="specimen-body">
                  <h3 className="specimen-title">{title}</h3>
                  {sci && (
                    <div className="sci-line">
                      <em>{sci}</em>
                    </div>
                  )}
                  {pct !== null && (
                    <div className="conf-track">
                      <div className={s.status === "VERIFIED" ? "conf-fill" : confTone(pct)} style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  <div className="specimen-meta">
                    <span className="row" style={{ gap: 5, textTransform: "capitalize" }}>
                      <HabitatIcon habitat={String(s.habitat)} size={12} />
                      <span>{String(s.habitat)}</span>
                    </span>
                    <span className="mono">{formatShortDate(s.observed_at)}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
