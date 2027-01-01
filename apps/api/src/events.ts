import pg, { type Pool, type PoolClient } from "pg";
import { buildPgConfig } from "./db.js";

export const GMF_EVENT_CHANNEL = "gmf_events";

export interface FieldEvent {
  type: "sighting_created" | "sighting_updated" | "sighting_deleted";
  sightingId: string;
  ownerId: string;
  status: string;
  at: string;
}

/**
 * Emits a lightweight JSON event via PostgreSQL NOTIFY.
 * When called inside an open transaction, PostgreSQL delivers it strictly after COMMIT.
 */
export async function emitFieldEvent(
  db: Pool | PoolClient,
  event: Omit<FieldEvent, "at">
): Promise<void> {
  const payload: FieldEvent = { ...event, at: new Date().toISOString() };
  try {
    await db.query("SELECT pg_notify($1, $2)", [GMF_EVENT_CHANNEL, JSON.stringify(payload)]);
  } catch {
    // Live notifications are best-effort and must never break writes or worker jobs.
  }
}

type Listener = (event: FieldEvent) => void;

/**
 * Holds a single dedicated PostgreSQL LISTEN client and fans out notifications
 * to in-process SSE subscribers, with automatic reconnect on drop.
 */
export class FieldEventHub {
  private client: pg.Client | null = null;
  private readonly listeners = new Set<Listener>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private backoffMs = 1000;

  constructor(
    private readonly databaseUrl: string,
    private readonly sslCaPath = ""
  ) {}

  public start(): void {
    if (this.closed) return;
    void this.connect();
  }

  public subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public subscriberCount(): number {
    return this.listeners.size;
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(10_000, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private async connect(): Promise<void> {
    if (this.closed) return;
    const cfg = buildPgConfig(this.databaseUrl, { sslCaPath: this.sslCaPath });
    const client = new pg.Client({
      connectionString: cfg.connectionString,
      ssl: cfg.ssl,
      connectionTimeoutMillis: cfg.connectionTimeoutMillis,
    });
    this.client = client;

    client.on("notification", (msg) => {
      if (msg.channel !== GMF_EVENT_CHANNEL || !msg.payload) return;
      try {
        const parsed = JSON.parse(msg.payload) as FieldEvent;
        if (!parsed?.sightingId || !parsed?.status) return;
        for (const fn of this.listeners) {
          try {
            fn(parsed);
          } catch {
            // Isolate faulty subscriber callbacks.
          }
        }
      } catch {
        // Ignore malformed notify payloads.
      }
    });

    const onDisconnect = () => {
      if (this.client === client) this.client = null;
      client.removeAllListeners();
      void client.end().catch(() => {});
      this.scheduleReconnect();
    };
    client.on("error", onDisconnect);
    client.on("end", onDisconnect);

    try {
      await client.connect();
      await client.query(`LISTEN ${GMF_EVENT_CHANNEL}`);
      this.backoffMs = 1000;
    } catch {
      onDisconnect();
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.listeners.clear();
    const c = this.client;
    this.client = null;
    if (c) {
      c.removeAllListeners();
      await c.end().catch(() => {});
    }
  }
}
