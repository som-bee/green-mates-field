import React, { useState } from "react";
import type { CachedSpecies } from "../db";
import { HabitatIcon, Icon } from "../icons";
import {
  type AltCandidate,
  confTone,
  type DuplicateMatch,
  type LightboxState,
  type OverrideDraft,
  statusMeta,
} from "../types";

interface ReviewViewProps {
  queue: Record<string, unknown>[];
  speciesCatalog: CachedSpecies[];
  isCoord: boolean;
  reidentifying: Record<string, boolean>;
  confirmDeleteId: string | null;
  deletingId: string | null;
  onSetConfirmDelete: (id: string | null) => void;
  onReview: (id: string, action: "confirm" | "override" | "needs_photo" | "reject", draft?: OverrideDraft) => void;
  onReidentify: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenLightbox: (lb: LightboxState) => void;
}

export function ReviewView({
  queue,
  speciesCatalog,
  isCoord,
  reidentifying,
  confirmDeleteId,
  deletingId,
  onSetConfirmDelete,
  onReview,
  onReidentify,
  onDelete,
  onOpenLightbox,
}: ReviewViewProps) {
  const [drafts, setDrafts] = useState<Record<string, OverrideDraft>>({});
  const [openEdit, setOpenEdit] = useState<Record<string, boolean>>({});

  const getDraft = (item: Record<string, unknown>): OverrideDraft => {
    const id = String(item.id);
    return drafts[id] || { common: "", sci: "", bn: "", taxon: String(item.ai_taxon || "bird") };
  };

  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Human Verification</span>
          <h2>Review Desk {queue.length > 0 ? <span className="head-count mono">{queue.length}</span> : null}</h2>
          <p>Inspect diagnostic traits, confirm AI identifications, or override before publishing to the PBR.</p>
        </div>
      </div>

      {!queue.length ? (
        <div className="empty-plate">
          <div className="specimen-emblem">
            <Icon name="check" size={24} />
          </div>
          <h3>Queue is clear</h3>
          <p className="muted">All sightings have been verified or triaged. New submissions appear here live.</p>
        </div>
      ) : (
        queue.map((item) => {
          const id = String(item.id);
          const st = statusMeta(String(item.status));
          const draft = getDraft(item);
          const editing = Boolean(openEdit[id]);
          const traits = Array.isArray(item.ai_traits) ? (item.ai_traits as string[]) : [];
          const anatomyTraits = traits.filter((t) => !t.startsWith("Check:"));
          const checkNotes = traits.filter((t) => t.startsWith("Check:"));
          const dupes = Array.isArray(item.duplicates) ? (item.duplicates as DuplicateMatch[]) : [];
          const alts = Array.isArray(item.ai_alternatives) ? (item.ai_alternatives as AltCandidate[]) : [];
          const pct = item.ai_confidence ? Math.round(Number(item.ai_confidence) * 100) : null;

          const acQuery = (draft.common || draft.sci).trim().toLowerCase();
          const acMatches = acQuery.length >= 2
            ? speciesCatalog
                .filter((sp) => `${sp.common_name} ${sp.scientific_name} ${sp.local_name_bn}`.toLowerCase().includes(acQuery))
                .slice(0, 5)
            : [];

          return (
            <article key={id} className="triage-card">
              <div className="triage-media-col">
                {item.photoUrl ? (
                  <div
                    className="photo-zoom-wrap"
                    onClick={() =>
                      onOpenLightbox({
                        src: String(item.photoUrl),
                        title: String(item.ai_common || "Sighting Photo"),
                        subtitle: String(item.ai_scientific || ""),
                      })
                    }
                  >
                    <img className="triage-photo" src={String(item.photoUrl)} alt="" />
                    <span className="zoom-pill">
                      <Icon name="zoom" size={12} /> Inspect
                    </span>
                  </div>
                ) : (
                  <div className="triage-photo" />
                )}
                <div className="triage-meta mono">
                  <span>{Number(item.lat).toFixed(4)}, {Number(item.lng).toFixed(4)}</span>
                  <span>By {String(item.observer_name)}</span>
                </div>
              </div>

              <div className="triage-body">
                <div className="triage-head">
                  <div style={{ minWidth: 0 }}>
                    <h3 className="triage-title">{String(item.ai_common || "Manual ID Required")}</h3>
                    <div className="sci-line" style={{ fontSize: "0.92rem" }}>
                      <em>{String(item.ai_scientific || "Unidentified specimen")}</em>
                      {item.ai_bn ? <span className="bn-text"> · {String(item.ai_bn)}</span> : null}
                    </div>
                  </div>
                  <span className={st.cls}>{st.label}</span>
                </div>

                {dupes.length > 0 && (
                  <div className="dupe-banner">
                    <Icon name="alert" size={14} />
                    <span>
                      Possible duplicate of <strong>{dupes[0].commonName}</strong>{" "}
                      <span className="mono faint">(dHash Δ{dupes[0].distance})</span>
                    </span>
                  </div>
                )}

                {pct !== null && (
                  <div>
                    <div className="row" style={{ justifyContent: "space-between", fontSize: "0.78rem", marginBottom: 4 }}>
                      <span className="muted" style={{ textTransform: "capitalize" }}>
                        Confidence · {String(item.ai_taxon || "other")}
                      </span>
                      <span className="mono">{pct}%</span>
                    </div>
                    <div className="conf-track">
                      <div className={confTone(pct)} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}

                <div className="meta-pills">
                  <span className="pill" style={{ textTransform: "capitalize" }}>
                    <HabitatIcon habitat={String(item.habitat)} size={12} /> {String(item.habitat)}
                  </span>
                  {item.ai_status ? <span className="pill pill-info">{String(item.ai_status)}</span> : null}
                  {item.gateway_audit_hash ? (
                    <span className="pill mono" title={String(item.gateway_audit_hash)}>
                      audit {String(item.gateway_audit_hash).slice(0, 8)}
                    </span>
                  ) : null}
                </div>

                {anatomyTraits.length > 0 && (
                  <div className="trait-tags">
                    {anatomyTraits.map((t) => (
                      <span key={t} className="trait-tag">{t}</span>
                    ))}
                  </div>
                )}

                {checkNotes.map((note) => (
                  <div key={note} className="diagnostic-note">
                    {note.replace(/^Check:\s*/, "")}
                  </div>
                ))}

                {Boolean(item.notes) && (
                  <div className="quote-note">&ldquo;{String(item.notes)}&rdquo;</div>
                )}

                {alts.length > 0 && (
                  <div className="alt-row">
                    <span className="field-kicker" style={{ marginRight: 4 }}>Alternatives</span>
                    {alts.map((alt) => (
                      <button
                        key={`${alt.scientific_name}-${alt.common_name}`}
                        type="button"
                        className="chip chip-subtle"
                        onClick={() => {
                          setDrafts((p) => ({
                            ...p,
                            [id]: {
                              common: alt.common_name,
                              sci: alt.scientific_name,
                              taxon: String(item.ai_taxon || "other"),
                            },
                          }));
                          setOpenEdit((p) => ({ ...p, [id]: true }));
                        }}
                      >
                        {alt.common_name}{" "}
                        <span className="mono faint">{Math.round(Number(alt.confidence) * 100)}%</span>
                      </button>
                    ))}
                  </div>
                )}

                {editing && (
                  <div className="override-drawer">
                    <div className="grid-2-stack">
                      <input
                        placeholder="Override common name"
                        value={draft.common}
                        onChange={(e) => setDrafts((p) => ({ ...p, [id]: { ...draft, common: e.target.value } }))}
                      />
                      <input
                        placeholder="Override scientific name"
                        value={draft.sci}
                        onChange={(e) => setDrafts((p) => ({ ...p, [id]: { ...draft, sci: e.target.value } }))}
                      />
                    </div>
                    {acMatches.length > 0 && (
                      <div className="ac-list">
                        {acMatches.map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            className="ac-item"
                            onClick={() =>
                              setDrafts((p) => ({
                                ...p,
                                [id]: {
                                  common: sp.common_name,
                                  sci: sp.scientific_name,
                                  bn: sp.local_name_bn,
                                  taxon: sp.taxon_group,
                                },
                              }))
                            }
                          >
                            <span>
                              <strong>{sp.common_name}</strong>
                              {sp.local_name_bn ? <span className="bn-text muted"> · {sp.local_name_bn}</span> : null}
                            </span>
                            <span className="sci-line">{sp.scientific_name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenEdit((p) => ({ ...p, [id]: false }))}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!draft.common.trim() || !draft.sci.trim()}
                        onClick={() => onReview(id, "override", draft)}
                      >
                        Save Override
                      </button>
                    </div>
                  </div>
                )}

                <div className="triage-actions">
                  {Boolean(item.ai_common) && (
                    <button type="button" className="btn btn-primary" onClick={() => onReview(id, "confirm")}>
                      <Icon name="check" size={14} /> Confirm AI
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setOpenEdit((p) => ({ ...p, [id]: !p[id] }))}
                  >
                    <Icon name="sliders" size={14} /> {editing ? "Hide Edit" : "Override"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={Boolean(reidentifying[id])}
                    onClick={() => onReidentify(id)}
                    title="Re-run AI vision bypassing gateway cache"
                  >
                    <Icon name="spark" size={14} /> {reidentifying[id] ? "Queuing..." : "Re-run"}
                  </button>
                  <button type="button" className="btn btn-warn" onClick={() => onReview(id, "needs_photo")}>
                    Needs Photo
                  </button>
                  <button type="button" className="btn btn-bad" onClick={() => onReview(id, "reject")}>
                    Reject
                  </button>
                  {isCoord && (
                    confirmDeleteId === id ? (
                      <>
                        <button type="button" className="btn btn-bad" disabled={deletingId === id} onClick={() => onDelete(id)}>
                          {deletingId === id ? "Deleting..." : "Confirm Delete"}
                        </button>
                        <button type="button" className="btn btn-ghost" onClick={() => onSetConfirmDelete(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-danger-text"
                        onClick={() => onSetConfirmDelete(id)}
                        title="Permanently delete sighting and R2 images"
                      >
                        <Icon name="trash" size={14} /> Delete
                      </button>
                    )
                  )}
                </div>
              </div>
            </article>
          );
        })
      )}
    </section>
  );
}
