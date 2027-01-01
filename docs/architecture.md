# Aranya (`green-mates-field`) — Architecture, Flows & Components

`green-mates-field` is an **offline-first Progressive Web App (PWA)** backed by a **Fastify API + PostGIS worker** running on modest ARM hardware (`raspi1`), with **Cloudflare R2** for media storage, **managed Aiven PostgreSQL 18.7 + PostGIS 3.6.4** for durable state, and **`https://ai.sombee.dev`** (scoped Ed25519 AI Agent Gateway) for vision triage.

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Mobile & Desktop PWA (React 19 + Vite 6)"]
    UI["App Shell (sw.js v22)"]
    EXIF["On-Device EXIF Reader<br/>(GPS + DateTimeOriginal)"]
    IDB["IndexedDB v2<br/>(Capture Queue + Species Guide)"]
    MAP["Leaflet OSM Map<br/>(Clustering + Spiderfy)"]
  end

  subgraph Edge["Cloudflare Edge"]
    CF["Cloudflare Tunnel<br/>(aranya.greenmates.org)"]
    R2["Cloudflare R2 Bucket<br/>(raw -> display/thumb/ai + DB backups)"]
  end

  subgraph Pi["raspi1 Host (Docker Compose)"]
    API["gmf-api (Fastify)<br/>pool=4 + 1 LISTEN"]
    WRK["gmf-worker (sharp + AI)<br/>pool=2, poll=5s"]
    CRON["Cron: 4d JWT Renew<br/>& Weekly R2 pg_dump"]
  end

  subgraph Data["Managed Cloud DB (TLS CA)"]
    PG["Aiven PostgreSQL 18.7<br/>+ PostGIS 3.6.4 (max=20)"]
  end

  subgraph AI["AI Control Plane"]
    GW["ai.sombee.dev<br/>(Ed25519 AI Gateway)"]
    LLM["gemini-3-flash-preview"]
  end

  UI --> EXIF --> IDB
  UI -->|"Direct Presigned PUT"| R2
  UI -->|"HTTPS REST + SSE"| CF --> API
  API -->|"TLS verify-full"| PG
  API -.->|"LISTEN/NOTIFY (gmf_events)"| UI
  WRK -->|"SKIP LOCKED jobs"| PG
  WRK <--> R2
  WRK -->|"Scoped 7d JWT"| GW --> LLM
  CRON -->|"Rotate token"| GW
  CRON -->|"pg_dump | gzip"| R2
```

## Component Map

### Frontend (`apps/web`)
| File | Responsibility |
| :--- | :--- |
| [apps/web/src/App.tsx](../apps/web/src/App.tsx) | Lean orchestrator shell: theme state (`Field Archive Dark` + `Herbarium Light`, persisted in `aranya_theme_v1`), responsive desktop nav + symmetric 5-slot mobile dock (raised center Camera shutter), offline cold-start cache, and SSE `EventSource` client. |
| [apps/web/src/types.ts](../apps/web/src/types.ts) | Shared frontend constants, view/entity interfaces, status & confidence helpers, and short date formatting. |
| [apps/web/src/icons.tsx](../apps/web/src/icons.tsx) | Uniform `1.75px` line icon set and `HabitatIcon` components (zero OS emoji chrome). |
| [apps/web/src/components/](../apps/web/src/components/) | Modular views & overlays: `AuthView`, `CaptureView`, `LogView` (skeletons + grid/list density toggle), `MapView` (full-bleed floating filters/drawer + dual-theme OSM tiles + clustering/spiderfy), `ReviewView` (calm triage cards + collapsible Override drawer), `PbrView` (eval dashboard + exports), `UsersView`, and `Overlays` (`SightingDetailSheet`, `SpeciesGuideSheet`). |
| [apps/web/src/index.css](../apps/web/src/index.css) | App-specific layout/map/triage rules layered atop **`@green-mates/design-system`** (`v1.2.0` — Field Archive Dark + Herbarium Light tokens, `Newsreader` + `Tiro Bangla` + `Instrument Sans` + `JetBrains Mono`, and shared UI primitives). |
| [apps/web/src/exif.ts](../apps/web/src/exif.ts) | Zero-dependency JPEG APP1/TIFF parser reading `GPSLatitude`/`GPSLongitude` and `DateTimeOriginal` on-device *before* Canvas compression strips EXIF. |
| [apps/web/src/compress.ts](../apps/web/src/compress.ts) | Client-side Canvas resize/compress (`~1600px` WebP/JPEG) to minimize trek bandwidth and R2 storage. |
| [apps/web/src/db.ts](../apps/web/src/db.ts) | `IndexedDB` v2 wrapper (`gm-field-offline`): `queue` store for pending offline sightings and `species` store for offline English/Bengali/scientific lookup & autocomplete. |
| [apps/web/src/Lightbox.tsx](../apps/web/src/Lightbox.tsx) | Touch-friendly fullscreen viewer with 2-finger pinch zoom, double-tap (`1x <-> 2.5x`), mouse wheel (`1x-5x`), drag pan, and keyboard shortcuts (`+`, `-`, `0`, `Esc`). |
| [apps/web/src/api.ts](../apps/web/src/api.ts) | Typed API client + 2-step presigned R2 upload (`syncSighting`). Attaches `Content-Type: application/json` only when a request body is present (Fastify 5 safe for `DELETE` and bodyless `POST`s). |
| [apps/web/public/sw.js](../apps/web/public/sw.js) | Service worker (`gm-field-shell-v22`): cache-first for immutable hashed `/assets/*`, network-first with shell fallback for HTML, bypasses `/api/` and `/healthz`. |

### Backend & Worker (`apps/api`)
| File | Responsibility |
| :--- | :--- |
| [apps/api/src/index.ts](../apps/api/src/index.ts) | API bootstrap, migration runner, graceful shutdown, listens on `:8095`. |
| [apps/api/src/workerMain.ts](../apps/api/src/workerMain.ts) | Dedicated worker loop polling `FOR UPDATE SKIP LOCKED` jobs (`WORKER_POLL_MS=5000` on managed cloud DB). |
| [apps/api/src/config.ts](../apps/api/src/config.ts) | Typed env loader including `DB_SSL_CA_PATH`, `DB_POOL_MAX`, `AI_VISION_MODEL` (default `gemini-3-flash-preview`), R2, and `ntfy` settings. |
| [apps/api/src/db.ts](../apps/api/src/db.ts) | `buildPgConfig` (strict `rejectUnauthorized: true` TLS via `aiven-ca.pem`), `createPool`, idempotent PostGIS migrations, and starter West Bengal species seed. |
| [apps/api/src/server.ts](../apps/api/src/server.ts) | Auth/RBAC routes, presign, idempotent `POST /api/sightings`, `DELETE /api/sightings/:id` (DB cascade + R2 cleanup), `/api/map`, `/api/reviews/queue` (with `dHash` duplicate matching), `/api/sightings/:id/reidentify`, `/api/pbr/summary` (including AI eval telemetry), formula-safe CSV/JSON exports, `/api/events` SSE stream, and built PWA static serving. |
| [apps/api/src/events.ts](../apps/api/src/events.ts) | `emitFieldEvent` (`pg_notify` inside transactions so notifications fire strictly after `COMMIT`) and `FieldEventHub` (single dedicated `LISTEN gmf_events` client with exponential-backoff reconnect). |
| [apps/api/src/queue.ts](../apps/api/src/queue.ts) | Transactional job queue (`enqueueJob`, `claimNextJob` with 90s lease recovery, `completeJob`, `failJob` with exponential backoff up to 600s) supporting JSON `payload` (`{ bypassCache: true }`). |
| [apps/api/src/worker.ts](../apps/api/src/worker.ts) | `process_media` (`sharp` EXIF strip, `1600px` display / `420px` thumb / `1024px` AI WebP variants, `dHash` calculation, raw upload deletion) and `ai_identify` (gateway call, conservation sensitivity auto-flagging, graceful fallback to `NEEDS_REVIEW`). |
| [apps/api/src/vision.ts](../apps/api/src/vision.ts) | Diagnostic-first vision prompt (`observed_features` -> `lookalike_check` -> `common_name`), Indian viper/lookalike traits, strict `<= 0.70` confidence cap on screen/book/blurry/lookalike shots, Zod schema validation, optional `x-cache: bypass`. |
| [apps/api/src/dhash.ts](../apps/api/src/dhash.ts) | 64-bit perceptual difference hash (`sharp` `toColourspace("b-w")` `9x8` with explicit channel stride) + Hamming distance popcount. |
| [apps/api/src/storage.ts](../apps/api/src/storage.ts) | Cloudflare R2 S3-compatible presigned `PUT`/`GET` + buffer I/O (with local disk fallback for dev/CI). |
| [apps/api/src/auth.ts](../apps/api/src/auth.ts) | `scrypt` password hashing, HMAC-SHA256 `HttpOnly` session cookies (`gmf_session`), role hierarchy helpers. |
| [apps/api/src/geo.ts](../apps/api/src/geo.ts) | `~1.6 km` grid fuzzing for sensitive species (`NT`/`VU`/`EN`/`CR`) and CSV formula-injection neutralization. |

## End-to-End Sighting Flow

```mermaid
sequenceDiagram
  autonumber
  participant U as Volunteer PWA
  participant R2 as Cloudflare R2
  participant A as gmf-api
  participant DB as Aiven PG + PostGIS
  participant W as gmf-worker
  participant G as ai.sombee.dev

  U->>U: Extract EXIF GPS/date (before compress)
  U->>U: Compress photo -> WebP/JPEG (~250-400 KB)
  U->>U: Save to IndexedDB queue (works 100% offline)
  Note over U,A: When online (immediate or 25s retry loop)
  U->>A: POST /api/uploads/presign
  A-->>U: Presigned R2 PUT URL + rawKey
  U->>R2: PUT raw image directly (bypasses Pi & tunnel)
  U->>A: POST /api/sightings (clientUuid idempotency key)
  A->>DB: TX: insert sighting + media_asset + job + pg_notify(UPLOADED)
  A-->>U: 201 Created (or 200 deduplicated)
  W->>DB: Claim process_media (FOR UPDATE SKIP LOCKED)
  W->>R2: Read raw -> write display/thumb/ai WebP (EXIF stripped) -> delete raw
  W->>DB: Save dhash + enqueue ai_identify + pg_notify(AI_PROCESSING)
  W->>G: POST /v1/chat/completions (Bearer Ed25519 JWT, image_url)
  G-->>W: Diagnostic-first JSON + x-gateway-audit-hash
  W->>DB: Save ai_prediction + set AI_SUGGESTED or NEEDS_REVIEW + pg_notify
  DB-->>A: LISTEN gmf_events
  A-->>U: SSE event: sighting (live toast + debounced refresh)
```

## Sighting Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> UPLOADED: Synced to R2 + DB
  UPLOADED --> AI_PROCESSING: Worker claims process_media
  AI_PROCESSING --> AI_SUGGESTED: Confidence >= 0.85 and not sensitive
  AI_PROCESSING --> NEEDS_REVIEW: Confidence < 0.85, sensitive, or AI error
  AI_SUGGESTED --> AI_PROCESSING: Reviewer clicks Re-run AI (bypass cache)
  NEEDS_REVIEW --> AI_PROCESSING: Reviewer clicks Re-run AI (bypass cache)
  AI_SUGGESTED --> VERIFIED: Confirm AI or Override
  NEEDS_REVIEW --> VERIFIED: Confirm AI or Override
  AI_SUGGESTED --> NEEDS_PHOTO: Request clearer photo
  NEEDS_REVIEW --> NEEDS_PHOTO: Request clearer photo
  AI_SUGGESTED --> REJECTED: Reject submission
  NEEDS_REVIEW --> REJECTED: Reject submission
  VERIFIED --> [*]: Hard delete (coordinator only)
  REJECTED --> [*]: Hard delete (owner or coordinator)
```

## Database Schema & Connection Budget

Both `greenmates` (`green-mates-field`) and `aigateway` (`ai-gateway`) share one free **Aiven PostgreSQL 18.7** cluster (`1 GB` disk, `max_connections = 20`), verified with strict `aiven-ca.pem` TLS:

| Service | Pool / Client Allocation | Total |
| :--- | :--- | :---: |
| `gmf-api` | `DB_POOL_MAX=4` + `1` dedicated `LISTEN` client | `5` |
| `gmf-worker` | `DB_POOL_MAX=2` | `2` |
| `ai-gateway` | `DB_POOL_MAX=4` | `4` |
| **Headroom (admin / backup)** | Spare | **`9 / 20`** |

Core tables in `greenmates`: `users`, `species_catalog`, `sightings` (`exact_geom` + `public_geom` `GIST`-indexed), `media_assets` (`dhash` indexed), `ai_predictions`, `reviews`, and `jobs` (`payload` JSONB, partial ready index).

- **My Log & Map sorting:** ordered by `created_at DESC` so newly uploaded photos with older EXIF capture dates always appear at the top while still displaying their authentic `observed_at` date.
- **AI Eval Loop:** `GET /api/pbr/summary` joins `reviews` to the latest preceding `ai_predictions` row to compute live **Top-1 accuracy**, per-taxon latency/cost, and confusion pairs.

## Security, RBAC & Privacy

| Action | Public | Contributor | Reviewer | Coordinator |
| :--- | :---: | :---: | :---: | :---: |
| Public map & PBR summary/export | Fuzz sensitive GPS | Fuzz sensitive GPS | Exact GPS | Exact GPS |
| Capture & view My Log | - | Own | Own | Own |
| Review queue, Confirm/Override, Re-run AI | - | - | Yes | Yes |
| Hard `DELETE /api/sightings/:id` | - | Own non-`VERIFIED` | Own non-`VERIFIED` | Any (incl. `VERIFIED`) |
| Approve users & assign roles | - | - | - | Yes |

- `DELETE /api/sightings/:id` locks the row (`FOR UPDATE`), cascades DB rows, emits SSE `sighting_deleted`, and deletes all R2 objects (`raw`, `display`, `thumb`, `ai`) post-`COMMIT`.
- `/api/events` filters unverified events to the sighting owner and `reviewer`/`coordinator` roles (never broadcasts coordinates, notes, or `ownerId`).

## Operations & Disaster Recovery (`raspi1`)

- **4-day Ed25519 JWT rotation:** `renew-gmf-token.sh` (`15 4 */4 * *`) mints a fresh 7-day token for `green-mates-vision` (allowed models: `gemini-2.5-flash`, `gemini-3-flash-preview`), updates `.env` atomically (`chmod 600`), restarts `gmf-worker`, and alerts `ntfy` on failure.
- **Weekly cloud DB backup:** `backup-dbs-to-r2.sh` (`30 3 * * 0`) runs `postgres:18-alpine` `pg_dump` with strict `aiven-ca.pem` TLS against both `greenmates` (`~6 KB` gz) and `aigateway` (`~225 KB` gz), verifies `gzip -t`, uploads to R2 `backups/db/`, and keeps the latest **4** per DB (`< 1 MB` total of R2's free `10 GB`).
- **Rollback safety:** original local `pgdata` volumes and `docker-compose.local-backup.yml` remain parked behind Compose profile `local-db`.
