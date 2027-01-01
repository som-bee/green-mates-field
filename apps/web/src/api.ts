import type { CachedSpecies, QueuedSighting } from "./db";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: "contributor" | "reviewer" | "coordinator";
}

export class HttpError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "HttpError";
  }
}

async function reqJson<T>(url: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers as Record<string, string> | undefined) };
  // Fastify 5 rejects empty bodies when Content-Type: application/json is set (e.g. DELETE, POST without body).
  if (opts.body !== undefined && !("Content-Type" in headers)) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(url, {
    credentials: "include",
    ...opts,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError((data as { error?: string }).error || `HTTP ${res.status}`, res.status);
  return data as T;
}

export const api = {
  me: () => reqJson<{ user: AuthUser | null }>("/api/auth/me"),
  login: (email: string, password: string) =>
    reqJson<{ user: AuthUser }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (email: string, password: string, displayName: string) =>
    reqJson<{ user?: AuthUser; pendingApproval?: boolean; message?: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, displayName }),
    }),
  logout: () => reqJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  mySightings: () => reqJson<{ sightings: Record<string, unknown>[] }>("/api/sightings/mine"),
  mapPoints: (taxon = "all") => reqJson<{ points: MapPoint[] }>(`/api/map?taxon=${encodeURIComponent(taxon)}`),
  reviewQueue: () => reqJson<{ queue: Record<string, unknown>[] }>("/api/reviews/queue"),
  reidentify: (id: string) => reqJson<{ ok: boolean; status: string }>(`/api/sightings/${id}/reidentify`, { method: "POST" }),
  deleteSighting: (id: string) => reqJson<{ ok: boolean; deletedObjects: number }>(`/api/sightings/${id}`, { method: "DELETE" }),
  submitReview: (id: string, body: Record<string, unknown>) =>
    reqJson<{ ok: boolean; status: string }>(`/api/sightings/${id}/review`, { method: "POST", body: JSON.stringify(body) }),
  listSpecies: (q = "") => reqJson<{ species: CachedSpecies[] }>(`/api/species${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  pbrSummary: () =>
    reqJson<{
      totals: { verified: number; pending_review: number; unique_species: number; sensitive_count: number };
      byTaxon: { taxon_group: string; count: number }[];
      byHabitat: { habitat: string; count: number }[];
      ai: { calls: number; total_cost_usd: number; avg_latency_ms: number };
      eval: {
        reviewed: number;
        confirmed: number;
        overridden: number;
        top1AccuracyPct: number | null;
        confusionPairs: { ai_common: string; verified_common: string; count: number }[];
        byTaxon: {
          taxon_group: string;
          calls: number;
          avg_latency_ms: number;
          total_cost_usd: number;
          confirmed: number;
          overridden: number;
        }[];
      };
    }>("/api/pbr/summary"),
  listUsers: () => reqJson<{ users: Record<string, unknown>[] }>("/api/admin/users"),
  updateUser: (id: string, body: { approved?: boolean; role?: string }) =>
    reqJson<{ user: Record<string, unknown> }>(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
};

export interface MapPoint {
  id: string;
  commonName: string;
  scientificName: string;
  localNameBn: string;
  taxonGroup: string;
  conservationStatus: string;
  habitat: string;
  observedAt: string;
  lat: number;
  lng: number;
  fuzzed: boolean;
  thumbUrl: string | null;
}

/**
 * 2-step direct upload to Cloudflare R2 (presigned PUT) followed by idempotent sighting registration.
 */
export async function syncSighting(item: QueuedSighting): Promise<{ id: string; deduplicated: boolean }> {
  const presign = await reqJson<{ rawKey: string; url: string; headers: Record<string, string> }>("/api/uploads/presign", {
    method: "POST",
    body: JSON.stringify({ contentType: item.mimeType, fileSizeBytes: item.photoBlob.size }),
  });

  const upRes = await fetch(presign.url, {
    method: "PUT",
    headers: presign.headers,
    body: item.photoBlob,
  });
  if (!upRes.ok) {
    throw new Error(`Photo upload failed (HTTP ${upRes.status})`);
  }

  return reqJson<{ id: string; deduplicated: boolean }>("/api/sightings", {
    method: "POST",
    body: JSON.stringify({
      clientUuid: item.clientUuid,
      rawKey: presign.rawKey,
      mimeType: item.mimeType,
      lat: item.lat,
      lng: item.lng,
      habitat: item.habitat,
      notes: item.notes,
      observedAt: item.observedAt,
    }),
  });
}
