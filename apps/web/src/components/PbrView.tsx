import React from "react";
import type { api } from "../api";
import { HabitatIcon, Icon } from "../icons";

type PbrData = Awaited<ReturnType<typeof api.pbrSummary>>;

interface PbrViewProps {
  pbr: PbrData | null;
}

export function PbrView({ pbr }: PbrViewProps) {
  const maxTaxon = Math.max(1, ...(pbr?.byTaxon.map((t) => t.count) || [1]));
  const maxHabitat = Math.max(1, ...(pbr?.byHabitat.map((h) => h.count) || [1]));

  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">People&apos;s Biodiversity Register</span>
          <h2>Register &amp; Exports</h2>
          <p>Verified sightings ready for documentation, reporting, and model quality auditing.</p>
        </div>
        <div className="export-bar no-print">
          <a className="btn btn-primary btn-sm" href="/api/pbr/export?format=csv">
            <Icon name="download" size={14} /> CSV
          </a>
          <a className="btn btn-sm" href="/api/pbr/export?format=json">
            <Icon name="download" size={14} /> JSON
          </a>
          <button type="button" className="btn btn-sm" onClick={() => window.print()}>
            <Icon name="printer" size={14} /> Print
          </button>
        </div>
      </div>

      {!pbr ? (
        <div className="stats-strip">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stat-item">
              <div className="skeleton-line shimmer" style={{ width: 48, height: 26 }} />
              <div className="skeleton-line shimmer" style={{ width: 72, height: 10 }} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="stats-strip">
            <div className="stat-item">
              <span className="stat-v tone-ok">{pbr.totals.verified}</span>
              <span className="stat-k">Verified</span>
            </div>
            <div className="stat-item">
              <span className="stat-v">{pbr.totals.unique_species}</span>
              <span className="stat-k">Unique Species</span>
            </div>
            <div className="stat-item">
              <span className="stat-v tone-warn">{pbr.totals.pending_review}</span>
              <span className="stat-k">Pending Review</span>
            </div>
            <div className="stat-item">
              <span className="stat-v">{pbr.ai.calls}</span>
              <span className="stat-k mono">${Number(pbr.ai.total_cost_usd).toFixed(4)} AI</span>
            </div>
          </div>

          <div className="grid-2-stack" style={{ marginBottom: 16 }}>
            <div className="plate" style={{ marginBottom: 0 }}>
              <div className="plate-title">Taxon Distribution</div>
              {!pbr.byTaxon.length && <div className="muted">Verify sightings to populate taxon counts.</div>}
              {pbr.byTaxon.map((t) => (
                <div key={t.taxon_group} className="bar-row">
                  <div className="bar-head">
                    <span>{t.taxon_group}</span>
                    <span className="mono">{t.count}</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${(t.count / maxTaxon) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="plate" style={{ marginBottom: 0 }}>
              <div className="plate-title">Habitat Distribution</div>
              {!pbr.byHabitat.length && <div className="muted">Verify sightings to populate habitat counts.</div>}
              {pbr.byHabitat.map((h) => (
                <div key={h.habitat} className="bar-row">
                  <div className="bar-head">
                    <span className="row" style={{ gap: 6 }}>
                      <HabitatIcon habitat={h.habitat} size={13} /> {h.habitat}
                    </span>
                    <span className="mono">{h.count}</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill alt" style={{ width: `${(h.count / maxHabitat) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {pbr.eval && (
            <div className="plate">
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
                <div>
                  <span className="eyebrow" style={{ marginBottom: 2 }}>Evaluation Loop</span>
                  <h3 style={{ margin: 0, fontFamily: "var(--serif)", fontSize: "1.25rem", fontWeight: 500 }}>
                    AI Accuracy &amp; Telemetry
                  </h3>
                </div>
                <span className="pill pill-info mono">
                  Top-1: {pbr.eval.top1AccuracyPct !== null ? `${pbr.eval.top1AccuracyPct}%` : "n/a"}
                </span>
              </div>

              <div className="stats-strip" style={{ marginBottom: 16 }}>
                <div className="stat-item">
                  <span className="stat-v tone-ok">
                    {pbr.eval.top1AccuracyPct !== null ? `${pbr.eval.top1AccuracyPct}%` : "—"}
                  </span>
                  <span className="stat-k">Top-1 Acc ({pbr.eval.reviewed})</span>
                </div>
                <div className="stat-item">
                  <span className="stat-v">{pbr.eval.confirmed}</span>
                  <span className="stat-k">Confirmed</span>
                </div>
                <div className="stat-item">
                  <span className="stat-v tone-warn">{pbr.eval.overridden}</span>
                  <span className="stat-k">Overrides</span>
                </div>
                <div className="stat-item">
                  <span className="stat-v mono" style={{ fontSize: "1.28rem" }}>{pbr.ai.avg_latency_ms}ms</span>
                  <span className="stat-k">Avg Latency</span>
                </div>
              </div>

              <div className="grid-2-stack">
                <div>
                  <div className="field-kicker" style={{ marginBottom: 8 }}>Per-Taxon Performance</div>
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
                  <div className="field-kicker" style={{ marginBottom: 8 }}>Confusion Pairs</div>
                  {!pbr.eval.confusionPairs.length ? (
                    <div className="muted" style={{ fontSize: "0.84rem" }}>
                      Zero human overrides recorded yet — every reviewed prediction matched.
                    </div>
                  ) : (
                    <div className="table-scroll">
                      <table className="eval-table">
                        <thead><tr><th>AI Suggested</th><th>Verified As</th><th>#</th></tr></thead>
                        <tbody>
                          {pbr.eval.confusionPairs.map((cp) => (
                            <tr key={`${cp.ai_common}__${cp.verified_common}`}>
                              <td>{cp.ai_common}</td>
                              <td className="tone-ok">{cp.verified_common}</td>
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
    </section>
  );
}
