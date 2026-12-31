# Green Mates Field — Offline-First Biodiversity & PBR PWA

An offline-first mobile Progressive Web App built for **Tarakeshwar Green Mates** (West Bengal, India) to capture wildlife and flora sightings on low-signal treks, upload sanitized images directly to **Cloudflare R2**, triage species via our live **`https://ai.sombee.dev`** Zero-Trust AI Agent Gateway, route low-confidence or sensitive records to human reviewers, and export structured **People's Biodiversity Register (PBR)** datasets.

## Architecture

```mermaid
flowchart LR
  PWA["Mobile PWA<br/>(React + Vite + IndexedDB + Leaflet)"] -->|"Presigned PUT (direct)"| R2["Cloudflare R2<br/>(raw → sanitized WebP)"]
  PWA -->|"HTTPS (field.greenmates.org)"| API["Fastify API (TS)"]
  API --> PG["PostgreSQL 16 + PostGIS<br/>(GIST map + SKIP LOCKED jobs)"]
  Worker["Async Worker (sharp + AI)"] --> PG
  Worker --> R2
  Worker -->|"Scoped Ed25519 JWT"| GW["https://ai.sombee.dev<br/>(Phase 1 AI Agent Gateway)"]
  GW --> LLM["Gemini 2.5 Flash Vision"]
```

## Key Features
- **Offline-first capture:** Client-side Canvas compression (`~1600px` WebP/JPEG, ~250–400 KB), GPS lock, habitat chips, `IndexedDB` queue, and **idempotent sync** (`UNIQUE(client_uuid)`).
- **Cloudflare R2 object storage:** Direct presigned `PUT` uploads bypass Pi disk wear and tunnel size caps. Worker strips EXIF/GPS metadata with `sharp`, produces display/thumb/`1024px` AI variants, and deletes the raw unstripped upload.
- **Transactional job queue:** Postgres `FOR UPDATE SKIP LOCKED` with lease recovery and exponential backoff retries (see [ADR-002](docs/adr/002-postgres-skip-locked-queue.md)).
- **AI vision triage via `ai.sombee.dev`:** Scoped Ed25519 agent (`green-mates-vision`), strict Zod JSON schema validation, top-3 candidates + distinguishing traits, Bengali local names, and `gateway_audit_hash` lineage. Gracefully degrades to `NEEDS_REVIEW` if AI is unreachable or budget-capped.
- **Conservation GPS fuzzing:** `NT`/`VU`/`EN`/`CR` species (or flagged sightings) snap public map pins and public exports to a `~1.6 km` grid (`public_geom`); exact coordinates stay restricted to `reviewer`/`coordinator` roles.
- **Coordinator approval RBAC:** First signup (or `BOOTSTRAP_COORDINATOR_EMAIL`) becomes `coordinator`; subsequent signups wait for approval (optional `ntfy` alert).
- **PBR Register & Exports:** Taxon/habitat breakdown, AI cost telemetry, formula-safe CSV and JSON downloads.

## Local Development

```bash
cp .env.example .env
npm install
npm run typecheck
npm run build
npm test
```

## Production Deployment (`raspi1` + `field.greenmates.org`)

1. Create a **Cloudflare R2** bucket (`green-mates-field`) + S3 API token, and configure CORS allowing `PUT`/`GET` from `https://field.greenmates.org`.
2. Mint a scoped Ed25519 agent token on **`https://ai.sombee.dev`** for `green-mates-vision` (`models: ["gemini-2.5-flash"]`, `tools: []`, `piiMode: "redact"`).
3. Set `.env` on `raspi1` (`POSTGRES_PASSWORD`, `SESSION_SECRET`, `R2_*`, `AI_GATEWAY_AGENT_TOKEN`, `BOOTSTRAP_COORDINATOR_EMAIL`) and run `docker compose up -d --build`.
4. Route `field.greenmates.org` → `http://127.0.0.1:8095` via Cloudflare Tunnel.

## ADRs
- [ADR-001: Cloudflare R2 Object Storage via Presigned URLs](docs/adr/001-r2-object-storage.md)
- [ADR-002: PostgreSQL `SKIP LOCKED` Queue vs External Message Broker](docs/adr/002-postgres-skip-locked-queue.md)
