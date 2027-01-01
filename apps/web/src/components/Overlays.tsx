import React, { useMemo } from "react";
import type { CachedSpecies } from "../db";
import { HabitatIcon, Icon } from "../icons";
import { confTone, formatShortDate, type LightboxState, statusMeta } from "../types";

interface DetailSheetProps {
  sighting: Record<string, unknown>;
  isCoord: boolean;
  confirmDeleteId: string | null;
  deletingId: string | null;
  onSetConfirmDelete: (id: string | null) => void;
  onDelete: (id: string) => void;
  onOpenLightbox: (lb: LightboxState) => void;
  onClose: () => void;
}

export function SightingDetailSheet({
  sighting: s,
  isCoord,
  confirmDeleteId,
  deletingId,
  onSetConfirmDelete,
  onDelete,
  onOpenLightbox,
  onClose,
}: DetailSheetProps) {
  const sid = String(s.id);
  const canDelete = isCoord || String(s.status) !== "VERIFIED";
  const st = statusMeta(String(s.status));
  const pct = s.ai_confidence ? Math.round(Number(s.ai_confidence) * 100) : null;
  const title = String(s.confirmed_common || s.ai_common || "Pending identification");
  const sci = String(s.confirmed_scientific || s.ai_scientific || "");

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" />
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <span className={st.cls}>{st.label}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>

        {Boolean(s.thumbUrl) && (
          <div
            className="photo-zoom-wrap"
            onClick={() => onOpenLightbox({ src: String(s.thumbUrl), title, subtitle: sci })}
          >
            <img className="sheet-photo" src={String(s.thumbUrl)} alt={title} />
            <span className="zoom-pill">
              <Icon name="zoom" size={12} /> Zoom
            </span>
          </div>
        )}

        <h3 className="sheet-title">{title}</h3>
        <div className="sci-line" style={{ fontSize: "0.94rem", marginBottom: 12 }}>
          <em>{sci}</em>
          {s.confirmed_bn ? <span className="bn-text"> · {String(s.confirmed_bn)}</span> : null}
        </div>

        {pct !== null && (
          <div style={{ marginBottom: 14 }}>
            <div className="row" style={{ justifyContent: "space-between", fontSize: "0.78rem", marginBottom: 4 }}>
              <span className="muted" style={{ textTransform: "capitalize" }}>
                AI Confidence ({String(s.ai_taxon || "other")})
              </span>
              <span className="mono">{pct}%</span>
            </div>
            <div className="conf-track">
              <div className={confTone(pct)} style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        <div className="detail-meta-grid">
          <div className="detail-cell">
            <span className="field-kicker">Habitat</span>
            <span className="row" style={{ gap: 6, textTransform: "capitalize", fontWeight: 600 }}>
              <HabitatIcon habitat={String(s.habitat)} size={14} />
              <span>{String(s.habitat)}</span>
            </span>
          </div>
          <div className="detail-cell">
            <span className="field-kicker">Observed</span>
            <span className="mono" style={{ fontSize: "0.84rem" }}>
              {formatShortDate(s.observed_at)}
            </span>
          </div>
        </div>

        <div className="faint mono" style={{ marginBottom: s.notes ? 10 : 0 }}>
          {Number(s.lat).toFixed(5)}, {Number(s.lng).toFixed(5)}
          {s.is_sensitive ? " · fuzzed on public map" : ""}
        </div>

        {Boolean(s.notes) && <div className="quote-note">{String(s.notes)}</div>}

        {canDelete && (
          <div className="sheet-footer">
            {confirmDeleteId === sid ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSetConfirmDelete(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-bad btn-sm"
                  disabled={deletingId === sid}
                  onClick={() => onDelete(sid)}
                >
                  <Icon name="trash" size={13} />
                  {deletingId === sid ? "Deleting..." : "Confirm Delete"}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-bad btn-sm" onClick={() => onSetConfirmDelete(sid)}>
                <Icon name="trash" size={13} /> Delete Sighting
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface GuideSheetProps {
  species: CachedSpecies[];
  search: string;
  setSearch: (v: string) => void;
  onClose: () => void;
}

export function SpeciesGuideSheet({ species, search, setSearch, onClose }: GuideSheetProps) {
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return species;
    return species.filter((s) =>
      `${s.common_name} ${s.scientific_name} ${s.local_name_bn} ${s.taxon_group}`.toLowerCase().includes(q)
    );
  }, [species, search]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" />
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <div>
            <h3 className="sheet-title" style={{ marginBottom: 2 }}>Offline Species Guide</h3>
            <div className="faint mono">{species.length} cached Tarakeshwar / Bengal taxa</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="search-wrap" style={{ marginBottom: 12 }}>
          <Icon name="search" size={15} className="search-ico" />
          <input
            className="search-input"
            type="search"
            placeholder="English, Bengali, or scientific name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div style={{ maxHeight: "54dvh", overflowY: "auto" }}>
          {!filtered.length && <div className="muted" style={{ padding: "12px 0" }}>No matching species cached.</div>}
          {filtered.map((sp) => (
            <div key={sp.id} className="list-row" style={{ padding: "10px 0" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {sp.common_name}
                  {sp.local_name_bn ? <span className="bn-text muted"> · {sp.local_name_bn}</span> : null}
                </div>
                <div className="sci-line"><em>{sp.scientific_name}</em></div>
              </div>
              <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                <span className="pill" style={{ textTransform: "capitalize" }}>{sp.taxon_group}</span>
                <span className={`pill ${sp.conservation_status === "LC" ? "pill-ok" : "pill-warn"}`}>
                  {sp.conservation_status}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
