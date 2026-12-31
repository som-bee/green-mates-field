import type { Pool, PoolClient } from "pg";

export type JobKind = "process_media" | "ai_identify";

export interface JobRow {
  id: number;
  sighting_id: string;
  kind: JobKind;
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown>;
}

export async function enqueueJob(
  db: Pool | PoolClient,
  sightingId: string,
  kind: JobKind,
  maxAttempts = 4,
  payload: Record<string, unknown> = {}
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO jobs (sighting_id, kind, status, max_attempts, payload)
     VALUES ($1, $2, 'queued', $3, $4::jsonb)
     RETURNING id`,
    [sightingId, kind, maxAttempts, JSON.stringify(payload)]
  );
  return Number(rows[0].id);
}

/**
 * Claims one ready job (or a stale lease whose worker died) using PostgreSQL FOR UPDATE SKIP LOCKED.
 * Safe across multiple concurrent worker replicas with zero extra broker infrastructure.
 */
export async function claimNextJob(pool: Pool, leaseSeconds = 90): Promise<JobRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<JobRow>(
      `SELECT id, sighting_id, kind, attempts, max_attempts, COALESCE(payload, '{}'::jsonb) AS payload
       FROM jobs
       WHERE (status = 'queued' AND run_after <= NOW())
          OR (status = 'running' AND locked_until IS NOT NULL AND locked_until < NOW())
       ORDER BY id ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );
    const job = rows[0];
    if (!job) {
      await client.query("COMMIT");
      return null;
    }
    const upd = await client.query<{ attempts: number }>(
      `UPDATE jobs
       SET status = 'running',
           attempts = attempts + 1,
           locked_until = NOW() + make_interval(secs => $2),
           updated_at = NOW()
       WHERE id = $1
       RETURNING attempts`,
      [job.id, leaseSeconds]
    );
    await client.query("COMMIT");
    return { ...job, id: Number(job.id), attempts: Number(upd.rows[0].attempts) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function completeJob(pool: Pool, jobId: number): Promise<void> {
  await pool.query(
    `UPDATE jobs SET status = 'done', locked_until = NULL, updated_at = NOW() WHERE id = $1`,
    [jobId]
  );
}

export async function failJob(pool: Pool, job: JobRow, errMsg: string): Promise<"requeued" | "failed"> {
  const exhausted = job.attempts >= job.max_attempts;
  const backoffSec = Math.min(600, Math.pow(2, job.attempts) * 15);
  await pool.query(
    `UPDATE jobs
     SET status = $2,
         locked_until = NULL,
         run_after = NOW() + make_interval(secs => $3),
         last_error = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [job.id, exhausted ? "failed" : "queued", exhausted ? 0 : backoffSec, errMsg.slice(0, 500)]
  );
  return exhausted ? "failed" : "requeued";
}
