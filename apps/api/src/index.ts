import { loadConfig } from "./config.js";
import { createPool, runMigrations } from "./db.js";
import { buildApiServer } from "./server.js";
import { createStorage } from "./storage.js";

async function main() {
  const cfg = loadConfig();
  if (cfg.sessionSecret.startsWith("dev-session-secret")) {
    console.warn("[warn] Using default SESSION_SECRET. Set a strong secret in production!");
  }
  const pool = createPool(cfg.databaseUrl, { max: cfg.dbPoolMax, sslCaPath: cfg.dbSslCaPath });
  const storage = createStorage(cfg);
  await runMigrations(pool);

  const app = await buildApiServer(pool, storage, cfg);
  const stop = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());

  await app.listen({ host: cfg.host, port: cfg.port });
  console.log(`[api] green-mates-field listening on http://${cfg.host}:${cfg.port} | storage=${storage.driver}`);
}

main().catch((err) => {
  console.error("[api fatal]", err);
  process.exit(1);
});
