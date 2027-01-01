import { loadConfig } from "./config.js";
import { createPool, runMigrations } from "./db.js";
import { createStorage } from "./storage.js";
import { runWorkerTick } from "./worker.js";

async function main() {
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl, { max: cfg.dbPoolMax, sslCaPath: cfg.dbSslCaPath });
  const storage = createStorage(cfg);
  await runMigrations(pool);

  console.log(`[worker] started | storage=${storage.driver} | poll=${cfg.workerPollMs}ms | gateway=${cfg.aiGatewayUrl}`);
  let stopping = false;
  const stop = async () => {
    stopping = true;
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());

  while (!stopping) {
    const worked = await runWorkerTick(pool, storage, cfg);
    if (!worked) {
      await new Promise((r) => setTimeout(r, cfg.workerPollMs));
    }
  }
}

main().catch((err) => {
  console.error("[worker fatal]", err);
  process.exit(1);
});
