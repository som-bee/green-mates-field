# Aranya — Offline-First Biodiversity & PBR PWA (`green-mates-field`)

An offline-first mobile Progressive Web App built for **Tarakeshwar Green Mates** (West Bengal, India) to capture wildlife and flora sightings on low-signal treks, upload sanitized images directly to **Cloudflare R2**, triage species via our live **`https://ai.sombee.dev`** Zero-Trust AI Agent Gateway, route low-confidence or sensitive records to human reviewers, and export structured **People's Biodiversity Register (PBR)** datasets.

## Architecture

```mermaid
flowchart LR
  PWA["Mobile PWA<br/>(React 19 + EXIF + IndexedDB v2 + Leaflet)"] -->|"Presigned PUT (direct)"| R2["Cloudflare R2<br/>(raw -> sanitized WebP + DB backups)"]
  PWA <-->|"HTTPS REST + SSE (aranya.greenmates.org)"| API["gmf-api (Fastify)"]
  API <-->|"TLS verify-full"| PG["Aiven PostgreSQL 18.7<br/>+ PostGIS 3.6.4"]
  Worker["gmf-worker (sharp + dHash + AI)"] <--> PG
  Worker <--> R2
  Worker -->|"Scoped Ed25519 JWT (4d auto-renew)"| GW["https://ai.sombee.dev<br/>(AI Agent Gateway)"]
  GW --> LLM["gemini-3-flash-preview"]
```

For full component maps, sighting lifecycle sequence/state diagrams, RBAC matrix, connection budgets, and ops automation, see **[docs/architecture.md](docs/architecture.md)**.

## Screenshots

| Field Archive Dark (Sign-In & Identity) | Herbarium Light (Capture Studio) |
| :---: | :---: |
| ![Aranya Field Archive Dark sign-in screen](docs/screenshots/auth-dark.png) | ![Aranya Herbarium Light capture studio](docs/screenshots/capture-light.jpg) |

## Key Features
- **Dual editorial UI & offline-first capture:** **Field Archive Dark** and **Herbarium Light** themes (`Tiro Bangla` **`অরণ্য`** + `Fraunces` + `Instrument Sans` + `JetBrains Mono` + custom **Wetland Crest** vector mark). On-device JPEG **EXIF GPS & capture date extraction** before Canvas compression (`~1600px` WebP/JPEG), dual Camera + Gallery inputs, habitat swipe rail, `IndexedDB` v2 queue (with cold-start cached auth/log + 25s retry loop), and **idempotent sync** (`UNIQUE(client_uuid)`).
- **Real-time SSE updates:** PostgreSQL `LISTEN/NOTIFY` -> `GET /api/events` (Cloudflare-safe heartbeats) pushes live `UPLOADED -> AI_PROCESSING -> AI_SUGGESTED / NEEDS_REVIEW / VERIFIED / DELETED` transitions to **Log**, **Review**, **Map**, and **PBR**.
- **Cloudflare R2 object storage:** Direct presigned `PUT` uploads bypass Pi disk wear and tunnel caps. Worker strips EXIF metadata with `sharp`, writes display/thumb/`1024px` AI WebP variants, computes **64-bit perceptual `dHash`** for duplicate detection (`Hamming <= 12`, catches handheld re-shots), and deletes the raw upload.
- **Diagnostic-first AI vision via `ai.sombee.dev`:** Calls **`gemini-3-flash-preview`** with a scoped Ed25519 JWT (4-day auto-rotation cron). Enforces `observed_features -> lookalike_check -> common_name` reasoning, Indian viper/lookalike traits, strict `<= 0.70` confidence cap on book/screen/lookalike photos, wrapped lookalike notes, **1-tap `Alternatives` override chips**, and **`Re-run`** (`x-cache: bypass`).
- **Theme-aware spatial map:** Dual-theme OpenStreetMap tiles (dark filter / warm paper filter) with screen-space clustering and **radial thumbnail spiderfy**, plus conservation GPS fuzzing (`~1.6 km` grid) for `NT`/`VU`/`EN`/`CR` species.
- **Human-in-the-loop review & AI Eval:** Pinch-zoom **Lightbox** (`1x-5x`), offline cached Bengali/English/scientific **Species Guide & autocomplete**, `dHash` duplicate warning badges, collapsible Override drawer, role-safe hard **`DELETE`** (with R2 cleanup + live SSE), and an **AI Accuracy & Telemetry** dashboard (Top-1 accuracy %, per-taxon latency/cost, confusion pairs).
- **Smart PWA caching & managed cloud DB:** Explicit `Cache-Control` headers (`no-store` for `sw.js`, `index.html`, and `manifest.json`; `immutable` 1-year caching for hashed `/assets/*`), backed by **Aiven PostgreSQL 18.7 + PostGIS 3.6.4** with strict CA TLS (`rejectUnauthorized: true`) and weekly gzipped `pg_dump` backups straight to R2 (`< 1 MB` total for 4 snapshots per DB).

## Local Development

```bash
cp .env.example .env
npm install
npm run typecheck
npm run build
npm test   # 5/5 core tests (scrypt auth, cookies, GPS fuzz, CSV safety, dHash)
```

## Production Deployment (`raspi1` + `aranya.greenmates.org`)

1. Create a **Cloudflare R2** bucket (`green-mates-field`) + scoped S3 token, with CORS allowing `PUT`/`GET` from `https://aranya.greenmates.org` (and optional alias `https://field.greenmates.org`).
2. Provision **PostgreSQL + PostGIS** (e.g., Aiven `free-1-1gb`) and mount its CA cert as `DB_SSL_CA_PATH`.
3. Mint a scoped Ed25519 agent token on **`https://ai.sombee.dev`** for `green-mates-vision` (`models: ["gemini-2.5-flash", "gemini-3-flash-preview"]`, `tools: []`, `piiMode: "redact"`).
4. Set `.env` on `raspi1` (`DATABASE_URL`, `DB_SSL_CA_PATH`, `SESSION_SECRET`, `R2_*`, `AI_GATEWAY_AGENT_TOKEN`, `AI_VISION_MODEL`, `BOOTSTRAP_COORDINATOR_EMAIL`) and run `docker compose up -d --build`.
5. Route `aranya.greenmates.org` -> `http://127.0.0.1:8095` via Cloudflare Tunnel.

## Documentation & ADRs
- [Architecture, Flows & Components](docs/architecture.md)
- [ADR-001: Cloudflare R2 Object Storage via Presigned URLs](docs/adr/001-r2-object-storage.md)
- [ADR-002: PostgreSQL `SKIP LOCKED` Queue vs External Message Broker](docs/adr/002-postgres-skip-locked-queue.md)
