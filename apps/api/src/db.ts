import fs from "node:fs";
import { Pool, type PoolConfig } from "pg";

export function buildPgConfig(connectionString: string, opts: { max?: number; sslCaPath?: string } = {}): PoolConfig {
  const caPath = opts.sslCaPath || process.env.DB_SSL_CA_PATH || "";
  if (caPath && fs.existsSync(caPath)) {
    const cleaned = connectionString.replace(/([?&])sslmode=[^&]*&?/g, "$1").replace(/[?&]$/, "");
    return {
      connectionString: cleaned,
      ssl: { ca: fs.readFileSync(caPath, "utf8"), rejectUnauthorized: true },
      max: opts.max ?? 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    };
  }
  return {
    connectionString,
    max: opts.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
  };
}

export function createPool(connectionString: string, opts: { max?: number; sslCaPath?: string } = {}): Pool {
  return new Pool(buildPgConfig(connectionString, opts));
}

// Starter West Bengal / Hooghly / Tarakeshwar local species catalog (expandable via UI/API)
const SEED_SPECIES: { scientific: string; common: string; bn: string; taxon: string; status: string }[] = [
  { scientific: "Halcyon smyrnensis", common: "White-throated Kingfisher", bn: "সাদাবুক মাছরাঙা", taxon: "bird", status: "LC" },
  { scientific: "Alcedo atthis", common: "Common Kingfisher", bn: "ছোট মাছরাঙা", taxon: "bird", status: "LC" },
  { scientific: "Copsychus saularis", common: "Oriental Magpie-Robin", bn: "দোয়েল", taxon: "bird", status: "LC" },
  { scientific: "Dicrurus macrocercus", common: "Black Drongo", bn: "ফিঙে", taxon: "bird", status: "LC" },
  { scientific: "Ardeola grayii", common: "Indian Pond Heron", bn: "কানি বক", taxon: "bird", status: "LC" },
  { scientific: "Phalacrocorax niger", common: "Little Cormorant", bn: "পানকৌড়ি", taxon: "bird", status: "LC" },
  { scientific: "Merops orientalis", common: "Asian Green Bee-eater", bn: "সবুজ বাঁশপাতি", taxon: "bird", status: "LC" },
  { scientific: "Papilio polytes", common: "Common Mormon", bn: "সাধারণ মরমন", taxon: "butterfly", status: "LC" },
  { scientific: "Danaus chrysippus", common: "Plain Tiger", bn: "সাধারণ বাঘ প্রজাপতি", taxon: "butterfly", status: "LC" },
  { scientific: "Azadirachta indica", common: "Neem", bn: "নিম", taxon: "flora", status: "LC" },
  { scientific: "Ficus benghalensis", common: "Banyan", bn: "বট", taxon: "flora", status: "LC" },
  { scientific: "Nymphaea nouchali", common: "Blue Water Lily", bn: "নীল শাপলা", taxon: "flora", status: "LC" },
  { scientific: "Varanus bengalensis", common: "Bengal Monitor", bn: "গুইসাপ", taxon: "reptile", status: "NT" },
  { scientific: "Calotes versicolor", common: "Oriental Garden Lizard", bn: "গিরগিটি", taxon: "reptile", status: "LC" },
  { scientific: "Prionailurus viverrinus", common: "Fishing Cat", bn: "মেছো বিড়াল", taxon: "mammal", status: "VU" },
];

export async function runMigrations(pool: Pool): Promise<void> {
  await pool.query(`CREATE EXTENSION IF NOT EXISTS postgis;`);
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'contributor' CHECK (role IN ('contributor', 'reviewer', 'coordinator')),
      approved BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS species_catalog (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      scientific_name TEXT UNIQUE NOT NULL,
      common_name TEXT NOT NULL,
      local_name_bn TEXT NOT NULL DEFAULT '',
      taxon_group TEXT NOT NULL DEFAULT 'other',
      conservation_status TEXT NOT NULL DEFAULT 'LC',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sightings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      client_uuid UUID UNIQUE NOT NULL,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      confirmed_species_id UUID REFERENCES species_catalog(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'UPLOADED'
        CHECK (status IN ('UPLOADED','AI_PROCESSING','AI_SUGGESTED','NEEDS_REVIEW','NEEDS_PHOTO','VERIFIED','REJECTED')),
      habitat TEXT NOT NULL DEFAULT 'other',
      notes TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      exact_geom GEOGRAPHY(Point, 4326) NOT NULL,
      public_geom GEOGRAPHY(Point, 4326) NOT NULL,
      is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
      observed_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sightings_public_geom ON sightings USING GIST (public_geom);
    CREATE INDEX IF NOT EXISTS idx_sightings_exact_geom ON sightings USING GIST (exact_geom);
    CREATE INDEX IF NOT EXISTS idx_sightings_status ON sightings (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sightings_user ON sightings (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS media_assets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sighting_id UUID NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
      raw_key TEXT NOT NULL,
      storage_key TEXT,
      thumb_key TEXT,
      ai_key TEXT,
      mime_type TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      size_bytes INTEGER,
      processed BOOLEAN NOT NULL DEFAULT FALSE,
      dhash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_media_sighting ON media_assets(sighting_id);
    ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS dhash TEXT;
    CREATE INDEX IF NOT EXISTS idx_media_dhash ON media_assets(dhash) WHERE dhash IS NOT NULL;

    CREATE TABLE IF NOT EXISTS ai_predictions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sighting_id UUID NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
      model_served TEXT,
      common_name TEXT NOT NULL,
      scientific_name TEXT NOT NULL,
      local_name_bn TEXT NOT NULL DEFAULT '',
      taxon_group TEXT NOT NULL DEFAULT 'other',
      conservation_status TEXT NOT NULL DEFAULT 'LC',
      confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
      alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
      key_traits JSONB NOT NULL DEFAULT '[]'::jsonb,
      cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      gateway_audit_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_pred_sighting ON ai_predictions(sighting_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reviews (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sighting_id UUID NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
      reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK (action IN ('confirm','override','needs_photo','reject')),
      species_id UUID REFERENCES species_catalog(id) ON DELETE SET NULL,
      comment TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_sighting ON reviews(sighting_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS jobs (
      id BIGSERIAL PRIMARY KEY,
      sighting_id UUID NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('process_media', 'ai_identify')),
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 4,
      run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      locked_until TIMESTAMPTZ,
      last_error TEXT,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_ready ON jobs(status, run_after) WHERE status IN ('queued','running');
    ALTER TABLE jobs ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb;
  `);

  for (const s of SEED_SPECIES) {
    await pool.query(
      `INSERT INTO species_catalog (scientific_name, common_name, local_name_bn, taxon_group, conservation_status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (scientific_name) DO NOTHING`,
      [s.scientific, s.common, s.bn, s.taxon, s.status]
    );
  }
}
