import type { Pool } from "pg";
import sharp from "sharp";
import type { ApiConfig } from "./config.js";
import { computeDHash } from "./dhash.js";
import { emitFieldEvent } from "./events.js";
import { isSensitiveStatus } from "./geo.js";
import { claimNextJob, completeJob, enqueueJob, failJob, type JobRow } from "./queue.js";
import type { MediaStorage } from "./storage.js";
import { identifySpeciesViaGateway } from "./vision.js";

async function handleProcessMedia(pool: Pool, storage: MediaStorage, cfg: ApiConfig, job: JobRow): Promise<void> {
  const { rows } = await pool.query<{ id: string; raw_key: string; sighting_id: string }>(
    `SELECT id, raw_key, sighting_id FROM media_assets WHERE sighting_id = $1 AND processed = FALSE LIMIT 1`,
    [job.sighting_id]
  );
  const asset = rows[0];
  if (!asset) return;

  const rawBuf = await storage.getObjectBuffer(asset.raw_key);

  // Rotate applies EXIF orientation; outputting WebP strips all raw EXIF/GPS metadata automatically.
  const displayBuf = await sharp(rawBuf)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  const thumbBuf = await sharp(rawBuf)
    .rotate()
    .resize({ width: 420, height: 420, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();

  const aiBuf = await sharp(rawBuf)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 76 })
    .toBuffer();

  const dhash = await computeDHash(rawBuf).catch(() => null);

  const prefix = `public/${asset.sighting_id}/${asset.id}`;
  const storageKey = `${prefix}.webp`;
  const thumbKey = `${prefix}_thumb.webp`;
  const aiKey = `ai/${asset.sighting_id}/${asset.id}.webp`;

  await Promise.all([
    storage.putObjectBuffer(storageKey, displayBuf.data, "image/webp"),
    storage.putObjectBuffer(thumbKey, thumbBuf, "image/webp"),
    storage.putObjectBuffer(aiKey, aiBuf, "image/webp"),
  ]);

  await pool.query(
    `UPDATE media_assets
     SET storage_key = $2, thumb_key = $3, ai_key = $4,
         mime_type = 'image/webp', width = $5, height = $6,
         size_bytes = $7, processed = TRUE, dhash = $8
     WHERE id = $1`,
    [asset.id, storageKey, thumbKey, aiKey, displayBuf.info.width, displayBuf.info.height, displayBuf.info.size, dhash]
  );

  // Remove raw unstripped upload once sanitized variants are persisted.
  await storage.deleteObject(asset.raw_key).catch(() => {});

  await pool.query(`UPDATE sightings SET status = 'AI_PROCESSING', updated_at = NOW() WHERE id = $1`, [job.sighting_id]);
  const ownerRes = await pool.query<{ user_id: string }>(`SELECT user_id FROM sightings WHERE id = $1`, [job.sighting_id]);
  if (ownerRes.rows[0]) {
    await emitFieldEvent(pool, {
      type: "sighting_updated",
      sightingId: job.sighting_id,
      ownerId: ownerRes.rows[0].user_id,
      status: "AI_PROCESSING",
    });
  }
  await enqueueJob(pool, job.sighting_id, "ai_identify", cfg.workerMaxAttempts);
}

async function handleAiIdentify(pool: Pool, storage: MediaStorage, cfg: ApiConfig, job: JobRow): Promise<void> {
  if (!cfg.aiGatewayAgentToken) {
    // Graceful degradation when AI token isn't wired yet — send straight to human review queue.
    const upd = await pool.query<{ user_id: string }>(
      `UPDATE sightings SET status = 'NEEDS_REVIEW', updated_at = NOW() WHERE id = $1 RETURNING user_id`,
      [job.sighting_id]
    );
    if (upd.rows[0]) {
      await emitFieldEvent(pool, {
        type: "sighting_updated",
        sightingId: job.sighting_id,
        ownerId: upd.rows[0].user_id,
        status: "NEEDS_REVIEW",
      });
    }
    return;
  }

  const { rows } = await pool.query<{
    user_id: string;
    habitat: string;
    notes: string;
    lat: number;
    lng: number;
    ai_key: string | null;
  }>(
    `SELECT s.user_id, s.habitat, s.notes, s.lat, s.lng, m.ai_key
     FROM sightings s
     LEFT JOIN media_assets m ON m.sighting_id = s.id AND m.processed = TRUE
     WHERE s.id = $1
     LIMIT 1`,
    [job.sighting_id]
  );
  const row = rows[0];
  if (!row || !row.ai_key) {
    const upd = await pool.query<{ user_id: string }>(
      `UPDATE sightings SET status = 'NEEDS_REVIEW', updated_at = NOW() WHERE id = $1 RETURNING user_id`,
      [job.sighting_id]
    );
    if (upd.rows[0]) {
      await emitFieldEvent(pool, {
        type: "sighting_updated",
        sightingId: job.sighting_id,
        ownerId: upd.rows[0].user_id,
        status: "NEEDS_REVIEW",
      });
    }
    return;
  }

  const aiBuf = await storage.getObjectBuffer(row.ai_key);
  const bypassCache = Boolean(job.payload?.bypassCache);
  const res = await identifySpeciesViaGateway(
    aiBuf,
    "image/webp",
    { habitat: row.habitat, notes: row.notes, lat: Number(row.lat), lng: Number(row.lng) },
    cfg,
    { bypassCache }
  );
  const p = res.prediction;

  await pool.query(
    `INSERT INTO ai_predictions (
      sighting_id, model_served, common_name, scientific_name, local_name_bn,
      taxon_group, conservation_status, confidence, alternatives, key_traits,
      cost_usd, latency_ms, gateway_audit_hash
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13)`,
    [
      job.sighting_id,
      res.modelServed,
      p.common_name,
      p.scientific_name,
      p.local_name_bn,
      p.taxon_group,
      p.conservation_status,
      p.confidence,
      JSON.stringify(p.alternatives),
      JSON.stringify(p.key_traits),
      res.costUsd,
      res.latencyMs,
      res.auditHash,
    ]
  );

  // Conservation guardrail: if AI flags NT/VU/EN/CR, hide exact GPS on public map automatically.
  const sensitive = isSensitiveStatus(p.conservation_status);
  const nextStatus = p.confidence >= cfg.aiConfidenceFasttrack && !sensitive ? "AI_SUGGESTED" : "NEEDS_REVIEW";
  await pool.query(
    `UPDATE sightings
     SET status = $2,
         is_sensitive = CASE WHEN $3 THEN TRUE ELSE is_sensitive END,
         updated_at = NOW()
     WHERE id = $1`,
    [job.sighting_id, nextStatus, sensitive]
  );
  await emitFieldEvent(pool, {
    type: "sighting_updated",
    sightingId: job.sighting_id,
    ownerId: row.user_id,
    status: nextStatus,
  });
}

export async function runWorkerTick(pool: Pool, storage: MediaStorage, cfg: ApiConfig): Promise<boolean> {
  const job = await claimNextJob(pool);
  if (!job) return false;

  try {
    if (job.kind === "process_media") {
      await handleProcessMedia(pool, storage, cfg, job);
    } else if (job.kind === "ai_identify") {
      await handleAiIdentify(pool, storage, cfg, job);
    }
    await completeJob(pool, job.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const outcome = await failJob(pool, job, msg);
    if (outcome === "failed") {
      // Never leave a contributor's sighting stuck in processing — route cleanly to human review.
      const upd = await pool
        .query<{ user_id: string }>(
          `UPDATE sightings SET status = 'NEEDS_REVIEW', updated_at = NOW() WHERE id = $1 RETURNING user_id`,
          [job.sighting_id]
        )
        .catch(() => null);
      if (upd?.rows[0]) {
        await emitFieldEvent(pool, {
          type: "sighting_updated",
          sightingId: job.sighting_id,
          ownerId: upd.rows[0].user_id,
          status: "NEEDS_REVIEW",
        });
      }
    }
    console.error(`[worker] job #${job.id} (${job.kind}) ${outcome}: ${msg}`);
  }
  return true;
}
