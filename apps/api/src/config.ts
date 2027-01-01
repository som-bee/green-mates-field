import fs from "node:fs";
import path from "node:path";

export interface ApiConfig {
  port: number;
  host: string;
  appOrigin: string;
  trustProxy: boolean;
  sessionSecret: string;
  bootstrapCoordinatorEmail: string;
  databaseUrl: string;
  dbSslCaPath: string;
  dbPoolMax: number;
  r2AccountId: string;
  r2Bucket: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  r2PublicBaseUrl: string;
  localMediaDir: string;
  aiGatewayUrl: string;
  aiGatewayAgentToken: string;
  aiVisionModel: string;
  aiConfidenceFasttrack: number;
  ntfyUrl: string;
  ntfyToken: string;
  workerPollMs: number;
  workerMaxAttempts: number;
}

function loadDotEnv(): void {
  for (const candidate of [path.resolve(process.cwd(), ".env"), path.resolve(process.cwd(), "../../.env")]) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#") || !t.includes("=")) continue;
      const eq = t.indexOf("=");
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!(k in process.env)) process.env[k] = v;
    }
    break;
  }
}

export function loadConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  loadDotEnv();
  return {
    port: Number(process.env.PORT ?? "8095"),
    host: process.env.HOST ?? "0.0.0.0",
    appOrigin: (process.env.APP_ORIGIN ?? "http://localhost:5173").replace(/\/+$/, ""),
    trustProxy: (process.env.TRUST_PROXY ?? "true").toLowerCase() === "true",
    sessionSecret: process.env.SESSION_SECRET ?? "dev-session-secret-change-me-32chars",
    bootstrapCoordinatorEmail: (process.env.BOOTSTRAP_COORDINATOR_EMAIL ?? "").trim().toLowerCase(),
    databaseUrl: process.env.DATABASE_URL ?? "postgres://greenmates:change-me@localhost:5432/greenmates",
    dbSslCaPath: process.env.DB_SSL_CA_PATH ?? "",
    dbPoolMax: Math.max(1, Math.min(20, Number(process.env.DB_POOL_MAX ?? "10"))),
    r2AccountId: process.env.R2_ACCOUNT_ID ?? "",
    r2Bucket: process.env.R2_BUCKET ?? "green-mates-field",
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
    r2PublicBaseUrl: (process.env.R2_PUBLIC_BASE_URL ?? "").replace(/\/+$/, ""),
    localMediaDir: process.env.LOCAL_MEDIA_DIR ?? path.resolve(process.cwd(), "media"),
    aiGatewayUrl: (process.env.AI_GATEWAY_URL ?? "https://ai.sombee.dev").replace(/\/+$/, ""),
    aiGatewayAgentToken: process.env.AI_GATEWAY_AGENT_TOKEN ?? "",
    aiVisionModel: process.env.AI_VISION_MODEL ?? "gemini-3-flash-preview",
    aiConfidenceFasttrack: Math.min(1, Math.max(0, Number(process.env.AI_CONFIDENCE_FASTTRACK ?? "0.85"))),
    ntfyUrl: process.env.NTFY_URL ?? "",
    ntfyToken: process.env.NTFY_TOKEN ?? "",
    workerPollMs: Math.max(500, Number(process.env.WORKER_POLL_MS ?? "3000")),
    workerMaxAttempts: Math.max(1, Number(process.env.WORKER_MAX_ATTEMPTS ?? "4")),
    ...overrides,
  };
}
