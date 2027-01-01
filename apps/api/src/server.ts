import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  buildCookieString,
  hasRole,
  hashPassword,
  parseCookieHeader,
  SESSION_COOKIE,
  type SessionClaims,
  signSession,
  type UserRole,
  verifyPassword,
  verifySession,
} from "./auth.js";
import type { ApiConfig } from "./config.js";
import { hammingDistanceHex } from "./dhash.js";
import { emitFieldEvent, FieldEventHub } from "./events.js";
import { csvEscape, fuzzLatLng, isSensitiveStatus } from "./geo.js";
import { enqueueJob } from "./queue.js";
import type { MediaStorage } from "./storage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, "../../web/dist");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const RegisterSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  displayName: z.string().min(2).max(80),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const PresignSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  fileSizeBytes: z.number().int().min(1).max(8 * 1024 * 1024),
});

const CreateSightingSchema = z.object({
  clientUuid: z.string().uuid(),
  rawKey: z.string().min(5).max(200),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  habitat: z.enum(["wetland", "agricultural", "orchard", "woodland", "roadside", "pond", "urban", "other"]).default("other"),
  notes: z.string().max(600).optional().default(""),
  observedAt: z.string().datetime().optional(),
});

const ReviewSchema = z.object({
  action: z.enum(["confirm", "override", "needs_photo", "reject"]),
  scientificName: z.string().max(160).optional(),
  commonName: z.string().max(160).optional(),
  localNameBn: z.string().max(160).optional(),
  taxonGroup: z.enum(["bird", "butterfly", "flora", "reptile", "mammal", "insect", "amphibian", "other"]).optional(),
  conservationStatus: z.enum(["LC", "NT", "VU", "EN", "CR", "DD"]).optional(),
  comment: z.string().max(500).optional().default(""),
});

async function notifyNtfy(cfg: ApiConfig, title: string, msg: string): Promise<void> {
  if (!cfg.ntfyUrl || !cfg.ntfyToken) return;
  await fetch(cfg.ntfyUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.ntfyToken}`,
      Title: title,
      Tags: "herb,sparkles",
    },
    body: msg,
  }).catch(() => {});
}

export async function buildApiServer(pool: Pool, storage: MediaStorage, cfg: ApiConfig) {
  const app = Fastify({ logger: false, trustProxy: cfg.trustProxy, bodyLimit: 10 * 1024 * 1024 });
  const eventHub = new FieldEventHub(cfg.databaseUrl, cfg.dbSslCaPath);
  eventHub.start();
  app.addHook("onClose", async () => {
    await eventHub.close();
  });

  // Support raw image PUT uploads strictly when using the local dev/CI fallback storage driver.
  app.addContentTypeParser(["image/jpeg", "image/png", "image/webp", "application/octet-stream"], { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });

  const isHttps = (req: FastifyRequest) => String(req.headers["x-forwarded-proto"] ?? "").toLowerCase() === "https";

  const getSession = (req: FastifyRequest): SessionClaims | null => {
    const cookies = parseCookieHeader(req.headers.cookie);
    return verifySession(cookies[SESSION_COOKIE], cfg.sessionSecret);
  };

  const requireAuth = (req: FastifyRequest, reply: FastifyReply, roles?: UserRole[]): SessionClaims | null => {
    const sess = getSession(req);
    if (!sess) {
      reply.code(401).send({ error: "Authentication required" });
      return null;
    }
    if (roles && !hasRole(sess.role, roles)) {
      reply.code(403).send({ error: "Insufficient permissions" });
      return null;
    }
    return sess;
  };

  app.get("/healthz", async () => ({
    ok: true,
    storage: storage.driver,
    aiGatewayConfigured: Boolean(cfg.aiGatewayAgentToken),
    sseSubscribers: eventHub.subscriberCount(),
  }));

  // --- Real-time SSE Stream (backed by Postgres LISTEN/NOTIFY) ---
  app.get("/api/events", async (req, reply) => {
    const sess = requireAuth(req, reply);
    if (!sess) return;

    const privileged = hasRole(sess.role, ["reviewer", "coordinator"]);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.flushHeaders?.();
    raw.write("retry: 3000\n");
    raw.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const unsubscribe = eventHub.subscribe((ev) => {
      const visible = ev.ownerId === sess.uid || privileged || ev.status === "VERIFIED" || ev.type === "sighting_deleted";
      if (!visible) return;
      try {
        raw.write(
          `event: sighting\ndata: ${JSON.stringify({
            type: ev.type,
            sightingId: ev.sightingId,
            status: ev.status,
            mine: ev.ownerId === sess.uid,
            at: ev.at,
          })}\n\n`
        );
      } catch {
        cleanup();
      }
    });

    const heartbeat = setInterval(() => {
      try {
        raw.write(": ping\n\n");
      } catch {
        cleanup();
      }
    }, 25_000);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      unsubscribe();
      try {
        if (!raw.writableEnded) raw.end();
      } catch {
        // Ignore already-closed sockets.
      }
    };

    req.raw.on("close", cleanup);
    raw.on("close", cleanup);
  });

  // --- Auth & Coordinator Approval ---
  app.post("/api/auth/register", async (req, reply) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.flattenError(parsed.error) });
    const email = parsed.data.email.trim().toLowerCase();

    const exists = await pool.query("SELECT 1 FROM users WHERE email = $1", [email]);
    if (exists.rowCount) return reply.code(409).send({ error: "Email already registered" });

    const countRes = await pool.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM users");
    const isFirst = Number(countRes.rows[0]?.c ?? 0) === 0;
    const isBootstrap = isFirst || (cfg.bootstrapCoordinatorEmail && email === cfg.bootstrapCoordinatorEmail);
    const role: UserRole = isBootstrap ? "coordinator" : "contributor";
    const approved = Boolean(isBootstrap);
    const pwHash = hashPassword(parsed.data.password);

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, approved)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [email, pwHash, parsed.data.displayName.trim(), role, approved]
    );

    if (!approved) {
      void notifyNtfy(cfg, "Green Mates signup pending", `${parsed.data.displayName} (${email}) requested access.`);
      return reply.code(202).send({
        ok: true,
        pendingApproval: true,
        message: "Account created! A Green Mates coordinator must approve it before you can sign in.",
      });
    }

    const token = signSession({ uid: rows[0].id, email, name: parsed.data.displayName.trim(), role }, cfg.sessionSecret);
    reply.header("Set-Cookie", buildCookieString(token, isHttps(req)));
    return reply.code(201).send({
      user: { id: rows[0].id, email, displayName: parsed.data.displayName.trim(), role, approved: true },
    });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid email or password format" });
    const email = parsed.data.email.trim().toLowerCase();

    const { rows } = await pool.query<{
      id: string;
      email: string;
      password_hash: string;
      display_name: string;
      role: UserRole;
      approved: boolean;
    }>("SELECT id, email, password_hash, display_name, role, approved FROM users WHERE email = $1", [email]);
    const user = rows[0];
    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      return reply.code(401).send({ error: "Incorrect email or password" });
    }
    if (!user.approved) {
      return reply.code(403).send({ error: "Your account is still pending coordinator approval." });
    }

    const token = signSession({ uid: user.id, email: user.email, name: user.display_name, role: user.role }, cfg.sessionSecret);
    reply.header("Set-Cookie", buildCookieString(token, isHttps(req)));
    return { user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role, approved: true } };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    reply.header("Set-Cookie", buildCookieString("", isHttps(req), true));
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    const sess = getSession(req);
    if (!sess) return { user: null };
    return { user: { id: sess.uid, email: sess.email, displayName: sess.name, role: sess.role } };
  });

  // --- Coordinator User Management ---
  app.get("/api/admin/users", async (req, reply) => {
    if (!requireAuth(req, reply, ["coordinator"])) return;
    const { rows } = await pool.query(
      "SELECT id, email, display_name, role, approved, created_at FROM users ORDER BY approved ASC, created_at DESC"
    );
    return { users: rows };
  });

  app.patch("/api/admin/users/:id", async (req, reply) => {
    if (!requireAuth(req, reply, ["coordinator"])) return;
    const { id } = req.params as { id: string };
    const body = z
      .object({
        approved: z.boolean().optional(),
        role: z.enum(["contributor", "reviewer", "coordinator"]).optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: z.flattenError(body.error) });
    const res = await pool.query(
      `UPDATE users
       SET approved = COALESCE($2, approved),
           role = COALESCE($3, role)
       WHERE id = $1
       RETURNING id, email, display_name, role, approved`,
      [id, body.data.approved ?? null, body.data.role ?? null]
    );
    if (!res.rowCount) return reply.code(404).send({ error: "User not found" });
    return { user: res.rows[0] };
  });

  // --- Presigned R2 Upload (or local test driver) ---
  app.post("/api/uploads/presign", async (req, reply) => {
    const sess = requireAuth(req, reply);
    if (!sess) return;
    const parsed = PresignSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.flattenError(parsed.error) });
    const ext = parsed.data.contentType === "image/png" ? "png" : parsed.data.contentType === "image/webp" ? "webp" : "jpg";
    const rawKey = `raw/${sess.uid}/${crypto.randomUUID()}.${ext}`;
    const signed = await storage.createUploadUrl(rawKey, parsed.data.contentType, 300);
    return { rawKey, ...signed, driver: storage.driver };
  });

  if (storage.driver === "local") {
    app.put("/api/media/local", async (req, reply) => {
      const sess = requireAuth(req, reply);
      if (!sess) return;
      const key = String((req.query as { key?: string }).key ?? "");
      if (!key.startsWith(`raw/${sess.uid}/`)) return reply.code(403).send({ error: "Forbidden upload key" });
      await storage.putObjectBuffer(key, req.body as Buffer, String(req.headers["content-type"] ?? "image/webp"));
      return reply.code(200).send({ ok: true });
    });
    app.get("/api/media/local", async (req, reply) => {
      const key = String((req.query as { key?: string }).key ?? "");
      if (!key.startsWith("public/") && !key.startsWith("raw/")) return reply.code(403).send({ error: "Forbidden key" });
      const buf = await storage.getObjectBuffer(key);
      const ext = path.extname(key);
      reply.header("Content-Type", MIME_TYPES[ext] ?? "image/webp").send(buf);
    });
  }

  // --- Idempotent Sighting Creation ---
  app.post("/api/sightings", async (req, reply) => {
    const sess = requireAuth(req, reply);
    if (!sess) return;
    const parsed = CreateSightingSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.flattenError(parsed.error) });
    const d = parsed.data;
    if (!d.rawKey.startsWith(`raw/${sess.uid}/`)) {
      return reply.code(403).send({ error: "Upload key does not belong to current user" });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<{ id: string; status: string }>(
        "SELECT id, status FROM sightings WHERE client_uuid = $1",
        [d.clientUuid]
      );
      if (existing.rows[0]) {
        await client.query("COMMIT");
        return reply.code(200).send({ id: existing.rows[0].id, status: existing.rows[0].status, deduplicated: true });
      }

      const fuzzed = fuzzLatLng(d.lat, d.lng, true);
      const observedAt = d.observedAt ?? new Date().toISOString();
      const ins = await client.query<{ id: string }>(
        `INSERT INTO sightings (
          client_uuid, user_id, status, habitat, notes, lat, lng, exact_geom, public_geom, is_sensitive, observed_at
        ) VALUES (
          $1, $2, 'UPLOADED', $3, $4, $5, $6,
          ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography,
          ST_SetSRID(ST_MakePoint($8, $7), 4326)::geography,
          FALSE, $9
        ) RETURNING id`,
        [d.clientUuid, sess.uid, d.habitat, d.notes, d.lat, d.lng, fuzzed.lat, fuzzed.lng, observedAt]
      );
      const sightingId = ins.rows[0].id;

      await client.query(
        `INSERT INTO media_assets (sighting_id, raw_key, mime_type) VALUES ($1, $2, $3)`,
        [sightingId, d.rawKey, d.mimeType]
      );
      await enqueueJob(client, sightingId, "process_media", cfg.workerMaxAttempts);
      await emitFieldEvent(client, {
        type: "sighting_created",
        sightingId,
        ownerId: sess.uid,
        status: "UPLOADED",
      });
      await client.query("COMMIT");
      return reply.code(201).send({ id: sightingId, status: "UPLOADED", deduplicated: false });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.get("/api/sightings/mine", async (req, reply) => {
    const sess = requireAuth(req, reply);
    if (!sess) return;
    const { rows } = await pool.query(
      `SELECT s.id, s.client_uuid, s.status, s.habitat, s.notes, s.lat, s.lng, s.observed_at, s.created_at, s.is_sensitive,
              sc.common_name AS confirmed_common, sc.scientific_name AS confirmed_scientific, sc.local_name_bn AS confirmed_bn,
              m.thumb_key, m.storage_key,
              ap.common_name AS ai_common, ap.scientific_name AS ai_scientific, ap.confidence AS ai_confidence, ap.taxon_group AS ai_taxon
       FROM sightings s
       LEFT JOIN species_catalog sc ON sc.id = s.confirmed_species_id
       LEFT JOIN LATERAL (SELECT thumb_key, storage_key FROM media_assets WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) m ON TRUE
       LEFT JOIN LATERAL (SELECT common_name, scientific_name, confidence, taxon_group FROM ai_predictions WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) ap ON TRUE
       WHERE s.user_id = $1
       ORDER BY s.created_at DESC
       LIMIT 100`,
      [sess.uid]
    );
    const items = await Promise.all(
      rows.map(async (r) => ({
        ...r,
        thumbUrl: r.thumb_key ? await storage.createReadUrl(String(r.thumb_key)) : null,
      }))
    );
    return { sightings: items };
  });

  // --- Public Spatial Map (PostGIS bbox + conservation GPS fuzzing) ---
  app.get("/api/map", async (req) => {
    const sess = getSession(req);
    const privileged = Boolean(sess && hasRole(sess.role, ["reviewer", "coordinator"]));
    const q = req.query as { bbox?: string; taxon?: string; includePending?: string };
    const bboxParts = (q.bbox ?? "").split(",").map(Number);
    const hasBbox = bboxParts.length === 4 && bboxParts.every((n) => Number.isFinite(n));
    const statuses = q.includePending === "true" && privileged ? ["VERIFIED", "AI_SUGGESTED", "NEEDS_REVIEW"] : ["VERIFIED"];

    const params: unknown[] = [statuses];
    let where = `s.status = ANY($1::text[])`;
    if (q.taxon && q.taxon !== "all") {
      params.push(q.taxon);
      where += ` AND COALESCE(sc.taxon_group, ap.taxon_group, 'other') = $${params.length}`;
    }
    if (hasBbox) {
      const [minLng, minLat, maxLng, maxLat] = bboxParts;
      params.push(minLng, minLat, maxLng, maxLat);
      where += ` AND ST_Intersects(s.public_geom::geometry, ST_MakeEnvelope($${params.length - 3}, $${params.length - 2}, $${params.length - 1}, $${params.length}, 4326))`;
    }

    const { rows } = await pool.query(
      `SELECT s.id, s.status, s.habitat, s.observed_at, s.is_sensitive, s.lat, s.lng,
              ST_Y(s.public_geom::geometry) AS pub_lat, ST_X(s.public_geom::geometry) AS pub_lng,
              COALESCE(sc.common_name, ap.common_name, 'Pending ID') AS common_name,
              COALESCE(sc.scientific_name, ap.scientific_name, '') AS scientific_name,
              COALESCE(sc.local_name_bn, ap.local_name_bn, '') AS local_name_bn,
              COALESCE(sc.taxon_group, ap.taxon_group, 'other') AS taxon_group,
              COALESCE(sc.conservation_status, ap.conservation_status, 'LC') AS conservation_status,
              m.thumb_key
       FROM sightings s
       LEFT JOIN species_catalog sc ON sc.id = s.confirmed_species_id
       LEFT JOIN LATERAL (SELECT * FROM ai_predictions WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) ap ON TRUE
       LEFT JOIN LATERAL (SELECT thumb_key FROM media_assets WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) m ON TRUE
       WHERE ${where}
       ORDER BY s.created_at DESC
       LIMIT 300`,
      params
    );

    const points = await Promise.all(
      rows.map(async (r) => {
        const sensitive = Boolean(r.is_sensitive) || isSensitiveStatus(String(r.conservation_status));
        const showExact = privileged || !sensitive;
        return {
          id: r.id,
          status: r.status,
          habitat: r.habitat,
          observedAt: r.observed_at,
          commonName: r.common_name,
          scientificName: r.scientific_name,
          localNameBn: r.local_name_bn,
          taxonGroup: r.taxon_group,
          conservationStatus: r.conservation_status,
          lat: showExact ? Number(r.lat) : Number(r.pub_lat),
          lng: showExact ? Number(r.lng) : Number(r.pub_lng),
          fuzzed: !showExact,
          thumbUrl: r.thumb_key ? await storage.createReadUrl(String(r.thumb_key)) : null,
        };
      })
    );
    return { points };
  });

  app.get("/api/species", async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").trim();
    const { rows } = q
      ? await pool.query(
          `SELECT * FROM species_catalog
           WHERE common_name ILIKE $1 OR scientific_name ILIKE $1 OR local_name_bn ILIKE $1
           ORDER BY common_name ASC LIMIT 30`,
          [`%${q}%`]
        )
      : await pool.query("SELECT * FROM species_catalog ORDER BY common_name ASC LIMIT 50");
    return { species: rows };
  });

  // --- Human-in-the-Loop Review Queue ---
  app.get("/api/reviews/queue", async (req, reply) => {
    if (!requireAuth(req, reply, ["reviewer", "coordinator"])) return;
    const { rows } = await pool.query(
      `SELECT s.id, s.status, s.habitat, s.notes, s.lat, s.lng, s.is_sensitive, s.observed_at,
              u.display_name AS observer_name,
              m.storage_key, m.thumb_key, m.dhash,
              ap.common_name AS ai_common, ap.scientific_name AS ai_scientific, ap.local_name_bn AS ai_bn,
              ap.taxon_group AS ai_taxon, ap.conservation_status AS ai_status, ap.confidence AS ai_confidence,
              ap.alternatives AS ai_alternatives, ap.key_traits AS ai_traits, ap.gateway_audit_hash
       FROM sightings s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN LATERAL (SELECT storage_key, thumb_key, dhash FROM media_assets WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) m ON TRUE
       LEFT JOIN LATERAL (SELECT * FROM ai_predictions WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) ap ON TRUE
       WHERE s.status IN ('NEEDS_REVIEW', 'AI_SUGGESTED')
       ORDER BY CASE WHEN s.status = 'NEEDS_REVIEW' THEN 0 ELSE 1 END, s.observed_at ASC
       LIMIT 100`
    );

    // Fetch existing dHashes across all sightings to flag near-duplicate re-uploads (Hamming <= 12 of 64 bits).
    const hashRes = await pool.query<{
      sighting_id: string;
      dhash: string;
      status: string;
      created_at: string;
      common_name: string | null;
    }>(
      `SELECT s.id AS sighting_id, m.dhash, s.status, s.created_at,
              COALESCE(sc.common_name, ap.common_name) AS common_name
       FROM sightings s
       JOIN LATERAL (SELECT dhash FROM media_assets WHERE sighting_id = s.id AND dhash IS NOT NULL ORDER BY created_at DESC LIMIT 1) m ON TRUE
       LEFT JOIN species_catalog sc ON sc.id = s.confirmed_species_id
       LEFT JOIN LATERAL (SELECT common_name FROM ai_predictions WHERE sighting_id = s.id ORDER BY created_at DESC LIMIT 1) ap ON TRUE
       WHERE s.status <> 'REJECTED'
       ORDER BY s.created_at DESC
       LIMIT 1000`
    );

    const items = await Promise.all(
      rows.map(async (r) => {
        const myHash = r.dhash ? String(r.dhash) : null;
        const duplicates = myHash
          ? hashRes.rows
              .filter((other) => other.sighting_id !== r.id)
              .map((other) => ({
                sightingId: other.sighting_id,
                status: other.status,
                createdAt: other.created_at,
                commonName: other.common_name || "Unknown",
                distance: hammingDistanceHex(myHash, other.dhash),
              }))
              .filter((d) => d.distance <= 12)
              .sort((a, b) => a.distance - b.distance)
              .slice(0, 3)
          : [];

        return {
          ...r,
          duplicates,
          photoUrl: r.storage_key ? await storage.createReadUrl(String(r.storage_key)) : null,
          thumbUrl: r.thumb_key ? await storage.createReadUrl(String(r.thumb_key)) : null,
        };
      })
    );
    return { queue: items };
  });

  // --- Reviewer-triggered AI re-identification (bypasses gateway cache) ---
  app.post("/api/sightings/:id/reidentify", async (req, reply) => {
    if (!requireAuth(req, reply, ["reviewer", "coordinator"])) return;
    const { id } = req.params as { id: string };
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const sRes = await client.query<{ id: string; user_id: string }>(
        `SELECT s.id, s.user_id
         FROM sightings s
         JOIN media_assets m ON m.sighting_id = s.id AND m.processed = TRUE AND m.ai_key IS NOT NULL
         WHERE s.id = $1
         LIMIT 1`,
        [id]
      );
      if (!sRes.rowCount) {
        await client.query("ROLLBACK");
        return reply.code(404).send({ error: "Processed sighting photo not found" });
      }
      await client.query(`UPDATE sightings SET status = 'AI_PROCESSING', updated_at = NOW() WHERE id = $1`, [id]);
      await enqueueJob(client, id, "ai_identify", cfg.workerMaxAttempts, { bypassCache: true });
      await emitFieldEvent(client, {
        type: "sighting_updated",
        sightingId: id,
        ownerId: sRes.rows[0].user_id,
        status: "AI_PROCESSING",
      });
      await client.query("COMMIT");
      return reply.code(202).send({ ok: true, status: "AI_PROCESSING" });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/sightings/:id/review", async (req, reply) => {
    const sess = requireAuth(req, reply, ["reviewer", "coordinator"]);
    if (!sess) return;
    const { id } = req.params as { id: string };
    const parsed = ReviewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.flattenError(parsed.error) });
    const d = parsed.data;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const sRes = await client.query<{ id: string; user_id: string }>("SELECT id, user_id FROM sightings WHERE id = $1", [id]);
      if (!sRes.rowCount) {
        await client.query("ROLLBACK");
        return reply.code(404).send({ error: "Sighting not found" });
      }
      const ownerId = sRes.rows[0].user_id;

      let speciesId: string | null = null;
      let sensitive = false;

      if (d.action === "confirm" || d.action === "override") {
        let sci = d.scientificName?.trim() ?? "";
        let common = d.commonName?.trim() ?? "";
        let bn = d.localNameBn?.trim() ?? "";
        let taxon = d.taxonGroup ?? "other";
        let status = d.conservationStatus ?? "LC";

        if (d.action === "confirm" && (!sci || !common)) {
          const pred = await client.query("SELECT * FROM ai_predictions WHERE sighting_id = $1 ORDER BY created_at DESC LIMIT 1", [id]);
          if (pred.rows[0]) {
            sci = pred.rows[0].scientific_name;
            common = pred.rows[0].common_name;
            bn = pred.rows[0].local_name_bn ?? "";
            taxon = pred.rows[0].taxon_group ?? "other";
            status = pred.rows[0].conservation_status ?? "LC";
          }
        }
        if (!sci || !common) {
          await client.query("ROLLBACK");
          return reply.code(400).send({ error: "Scientific and common names are required to verify" });
        }
        sensitive = isSensitiveStatus(status);
        const sp = await client.query<{ id: string }>(
          `INSERT INTO species_catalog (scientific_name, common_name, local_name_bn, taxon_group, conservation_status)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (scientific_name) DO UPDATE SET common_name = EXCLUDED.common_name
           RETURNING id`,
          [sci, common, bn, taxon, status]
        );
        speciesId = sp.rows[0].id;
      }

      const nextStatus =
        d.action === "confirm" || d.action === "override"
          ? "VERIFIED"
          : d.action === "needs_photo"
            ? "NEEDS_PHOTO"
            : "REJECTED";

      await client.query(
        `INSERT INTO reviews (sighting_id, reviewer_id, action, species_id, comment)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, sess.uid, d.action, speciesId, d.comment]
      );
      await client.query(
        `UPDATE sightings
         SET status = $2,
             confirmed_species_id = COALESCE($3, confirmed_species_id),
             is_sensitive = CASE WHEN $4 THEN TRUE ELSE is_sensitive END,
             updated_at = NOW()
         WHERE id = $1`,
        [id, nextStatus, speciesId, sensitive]
      );
      await emitFieldEvent(client, {
        type: "sighting_updated",
        sightingId: id,
        ownerId,
        status: nextStatus,
      });
      await client.query("COMMIT");
      return { ok: true, status: nextStatus, speciesId };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // --- Role-safe Hard Delete (DB cascade + R2 object cleanup + live SSE) ---
  app.delete("/api/sightings/:id", async (req, reply) => {
    const sess = requireAuth(req, reply);
    if (!sess) return;
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) {
      return reply.code(400).send({ error: "Invalid sighting id" });
    }

    const isCoord = hasRole(sess.role, ["coordinator"]);
    const keysToDelete: string[] = [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const sRes = await client.query<{ id: string; user_id: string; status: string }>(
        "SELECT id, user_id, status FROM sightings WHERE id = $1 FOR UPDATE",
        [id]
      );
      const row = sRes.rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        return reply.code(404).send({ error: "Sighting not found" });
      }
      if (!isCoord) {
        if (row.user_id !== sess.uid) {
          await client.query("ROLLBACK");
          return reply.code(403).send({ error: "You can only delete your own sightings" });
        }
        if (row.status === "VERIFIED") {
          await client.query("ROLLBACK");
          return reply.code(403).send({ error: "Verified PBR sightings can only be deleted by a coordinator" });
        }
      }

      const mediaRes = await client.query<{
        raw_key: string | null;
        storage_key: string | null;
        thumb_key: string | null;
        ai_key: string | null;
      }>("SELECT raw_key, storage_key, thumb_key, ai_key FROM media_assets WHERE sighting_id = $1", [id]);
      for (const m of mediaRes.rows) {
        for (const k of [m.raw_key, m.storage_key, m.thumb_key, m.ai_key]) {
          if (k && !keysToDelete.includes(k)) keysToDelete.push(k);
        }
      }

      await client.query("DELETE FROM sightings WHERE id = $1", [id]);
      await emitFieldEvent(client, {
        type: "sighting_deleted",
        sightingId: id,
        ownerId: row.user_id,
        status: "DELETED",
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    // Best-effort cleanup of R2/local storage variants after commit so DB never holds broken refs.
    await Promise.all(keysToDelete.map((k) => storage.deleteObject(k).catch(() => {})));
    return { ok: true, deletedObjects: keysToDelete.length };
  });

  // --- PBR Summary, AI Eval & Export ---
  app.get("/api/pbr/summary", async () => {
    const [totals, byTaxon, byHabitat, aiStats, evalTotals, confusionPairs, evalByTaxon] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'VERIFIED')::int AS verified,
          COUNT(*) FILTER (WHERE status IN ('NEEDS_REVIEW','AI_SUGGESTED'))::int AS pending_review,
          COUNT(DISTINCT confirmed_species_id) FILTER (WHERE status = 'VERIFIED')::int AS unique_species,
          COUNT(*) FILTER (WHERE status = 'VERIFIED' AND is_sensitive = TRUE)::int AS sensitive_count
        FROM sightings
      `),
      pool.query(`
        SELECT sc.taxon_group, COUNT(*)::int AS count
        FROM sightings s JOIN species_catalog sc ON sc.id = s.confirmed_species_id
        WHERE s.status = 'VERIFIED'
        GROUP BY sc.taxon_group ORDER BY count DESC
      `),
      pool.query(`
        SELECT habitat, COUNT(*)::int AS count
        FROM sightings WHERE status = 'VERIFIED'
        GROUP BY habitat ORDER BY count DESC
      `),
      pool.query(`
        SELECT COUNT(*)::int AS calls, COALESCE(SUM(cost_usd), 0)::float8 AS total_cost_usd,
               COALESCE(AVG(latency_ms), 0)::int AS avg_latency_ms
        FROM ai_predictions
      `),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE r.action IN ('confirm','override'))::int AS reviewed,
          COUNT(*) FILTER (WHERE r.action = 'confirm')::int AS confirmed,
          COUNT(*) FILTER (WHERE r.action = 'override')::int AS overridden
        FROM reviews r
        JOIN LATERAL (
          SELECT id FROM ai_predictions ap
          WHERE ap.sighting_id = r.sighting_id AND ap.created_at <= r.created_at
          ORDER BY ap.created_at DESC LIMIT 1
        ) pred ON TRUE
      `),
      pool.query(`
        SELECT pred.common_name AS ai_common, sc.common_name AS verified_common, COUNT(*)::int AS count
        FROM reviews r
        JOIN species_catalog sc ON sc.id = r.species_id
        JOIN LATERAL (
          SELECT common_name FROM ai_predictions ap
          WHERE ap.sighting_id = r.sighting_id AND ap.created_at <= r.created_at
          ORDER BY ap.created_at DESC LIMIT 1
        ) pred ON TRUE
        WHERE r.action = 'override' AND LOWER(pred.common_name) <> LOWER(sc.common_name)
        GROUP BY pred.common_name, sc.common_name
        ORDER BY count DESC
        LIMIT 8
      `),
      pool.query(`
        SELECT ap.taxon_group,
               COUNT(*)::int AS calls,
               COALESCE(AVG(ap.latency_ms), 0)::int AS avg_latency_ms,
               COALESCE(SUM(ap.cost_usd), 0)::float8 AS total_cost_usd,
               COUNT(*) FILTER (WHERE rev.action = 'confirm')::int AS confirmed,
               COUNT(*) FILTER (WHERE rev.action = 'override')::int AS overridden
        FROM ai_predictions ap
        LEFT JOIN LATERAL (
          SELECT action FROM reviews r
          WHERE r.sighting_id = ap.sighting_id AND r.action IN ('confirm','override')
          ORDER BY r.created_at DESC LIMIT 1
        ) rev ON TRUE
        GROUP BY ap.taxon_group
        ORDER BY calls DESC
      `),
    ]);
    const ev = evalTotals.rows[0] as { reviewed: number; confirmed: number; overridden: number };
    const top1AccuracyPct = ev.reviewed > 0 ? Number(((ev.confirmed / ev.reviewed) * 100).toFixed(1)) : null;
    return {
      totals: totals.rows[0],
      byTaxon: byTaxon.rows,
      byHabitat: byHabitat.rows,
      ai: aiStats.rows[0],
      eval: {
        reviewed: ev.reviewed,
        confirmed: ev.confirmed,
        overridden: ev.overridden,
        top1AccuracyPct,
        confusionPairs: confusionPairs.rows,
        byTaxon: evalByTaxon.rows,
      },
    };
  });

  app.get("/api/pbr/export", async (req, reply) => {
    const sess = getSession(req);
    const privileged = Boolean(sess && hasRole(sess.role, ["reviewer", "coordinator"]));
    const format = String((req.query as { format?: string }).format ?? "csv").toLowerCase();

    const { rows } = await pool.query(
      `SELECT s.id, s.observed_at, s.habitat, s.notes, s.is_sensitive,
              s.lat, s.lng, ST_Y(s.public_geom::geometry) AS pub_lat, ST_X(s.public_geom::geometry) AS pub_lng,
              sc.common_name, sc.scientific_name, sc.local_name_bn, sc.taxon_group, sc.conservation_status,
              u.display_name AS observer
       FROM sightings s
       JOIN species_catalog sc ON sc.id = s.confirmed_species_id
       JOIN users u ON u.id = s.user_id
       WHERE s.status = 'VERIFIED'
       ORDER BY sc.taxon_group ASC, sc.scientific_name ASC, s.observed_at DESC`
    );

    const records = rows.map((r) => {
      const fuzz = Boolean(r.is_sensitive) && !privileged;
      return {
        id: r.id,
        observedAt: r.observed_at,
        taxonGroup: r.taxon_group,
        commonName: r.common_name,
        scientificName: r.scientific_name,
        localNameBn: r.local_name_bn,
        conservationStatus: r.conservation_status,
        habitat: r.habitat,
        lat: fuzz ? Number(r.pub_lat) : Number(r.lat),
        lng: fuzz ? Number(r.pub_lng) : Number(r.lng),
        coordsFuzzed: fuzz,
        observer: r.observer,
        notes: r.notes,
      };
    });

    if (format === "json") {
      reply.header("Content-Disposition", 'attachment; filename="green-mates-pbr.json"');
      return { generatedAt: new Date().toISOString(), count: records.length, records };
    }

    const header = [
      "id",
      "observed_at",
      "taxon_group",
      "common_name",
      "scientific_name",
      "local_name_bn",
      "conservation_status",
      "habitat",
      "lat",
      "lng",
      "coords_fuzzed",
      "observer",
      "notes",
    ].join(",");
    const lines = records.map((r) =>
      [
        r.id,
        r.observedAt,
        r.taxonGroup,
        r.commonName,
        r.scientificName,
        r.localNameBn,
        r.conservationStatus,
        r.habitat,
        r.lat,
        r.lng,
        r.coordsFuzzed,
        r.observer,
        r.notes,
      ]
        .map(csvEscape)
        .join(",")
    );
    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="green-mates-pbr.csv"')
      .send([header, ...lines].join("\n") + "\n");
  });

  // --- Serve built PWA frontend (apps/web/dist) ---
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/")) {
      return reply.code(404).send({ error: "API route not found" });
    }
    if (!fs.existsSync(WEB_DIST_DIR)) {
      return reply.code(200).header("Content-Type", "text/plain").send("green-mates-field API running (web dist not built yet)");
    }
    const reqPath = req.url.split("?")[0];
    const safeRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const candidate = path.resolve(WEB_DIST_DIR, safeRel);
    const fileToSend = candidate.startsWith(WEB_DIST_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(WEB_DIST_DIR, "index.html");
    const ext = path.extname(fileToSend);
    const relServed = path.relative(WEB_DIST_DIR, fileToSend).replace(/\\/g, "/");
    if (relServed === "sw.js" || relServed === "index.html" || relServed === "manifest.json") {
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
    } else if (relServed.startsWith("assets/")) {
      reply.header("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      reply.header("Cache-Control", "public, max-age=3600");
    }
    reply.header("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream").send(fs.readFileSync(fileToSend));
  });

  return app;
}
