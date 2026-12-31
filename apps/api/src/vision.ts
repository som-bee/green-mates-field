import { z } from "zod";
import type { ApiConfig } from "./config.js";

const SpeciesPredictionSchema = z.object({
  common_name: z.string().min(1),
  scientific_name: z.string().min(1),
  local_name_bn: z.string().optional().default(""),
  taxon_group: z.enum(["bird", "butterfly", "flora", "reptile", "mammal", "insect", "amphibian", "other"]).default("other"),
  conservation_status: z.enum(["LC", "NT", "VU", "EN", "CR", "DD"]).optional().default("LC"),
  confidence: z.number().min(0).max(1),
  key_traits: z.array(z.string()).max(6).optional().default([]),
  alternatives: z
    .array(
      z.object({
        common_name: z.string(),
        scientific_name: z.string(),
        confidence: z.number().min(0).max(1),
      })
    )
    .max(3)
    .optional()
    .default([]),
});

export type SpeciesPrediction = z.infer<typeof SpeciesPredictionSchema>;

export interface VisionCallResult {
  prediction: SpeciesPrediction;
  modelServed: string;
  costUsd: number;
  latencyMs: number;
  auditHash: string | null;
}

/**
 * Calls our Phase 1 Zero-Trust AI Agent Gateway (https://ai.sombee.dev) using a scoped Ed25519 JWT
 * to classify biodiversity sightings into a strict validated JSON schema.
 */
export async function identifySpeciesViaGateway(
  imageBuffer: Buffer,
  mimeType: string,
  context: { habitat: string; notes: string; lat: number; lng: number },
  cfg: ApiConfig,
  opts: { bypassCache?: boolean } = {}
): Promise<VisionCallResult> {
  if (!cfg.aiGatewayAgentToken) {
    throw new Error("AI_GATEWAY_AGENT_TOKEN is not configured");
  }
  const startedAt = Date.now();
  const dataUrl = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;

  const systemPrompt = [
    "You are an expert naturalist assisting Tarakeshwar Green Mates (West Bengal, India) compile a People's Biodiversity Register.",
    "Identify the primary organism in the photo. Respond with ONLY valid JSON matching this exact shape (no markdown fences):",
    '{"common_name":"...","scientific_name":"...","local_name_bn":"...","taxon_group":"bird|butterfly|flora|reptile|mammal|insect|amphibian|other","conservation_status":"LC|NT|VU|EN|CR|DD","confidence":0.0,"key_traits":["..."],"alternatives":[{"common_name":"...","scientific_name":"...","confidence":0.0}]}',
    "Be honest and conservative with confidence (0.0 to 1.0). If unclear, set confidence below 0.5.",
  ].join("\n");

  const userText = `Habitat: ${context.habitat}. Rough region: West Bengal, India (~${context.lat.toFixed(2)}, ${context.lng.toFixed(2)}). Observer notes: ${context.notes || "none"}.`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${cfg.aiGatewayAgentToken}`,
  };
  if (opts.bypassCache) headers["x-cache"] = "bypass";

  const res = await fetch(`${cfg.aiGatewayUrl}/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: cfg.aiVisionModel,
      temperature: 0,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            { type: "text", text: userText },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`ai-gateway returned HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const auditHash = res.headers.get("x-gateway-audit-hash");
  const json = (await res.json()) as {
    model?: string;
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const rawContent = String(json.choices?.[0]?.message?.content ?? "").trim();
  const cleaned = rawContent.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed = SpeciesPredictionSchema.parse(JSON.parse(cleaned));

  const pt = Number(json.usage?.prompt_tokens ?? 300);
  const ct = Number(json.usage?.completion_tokens ?? 120);
  // Rough Gemini 2.5 Flash rate ($0.15/1M in, $0.60/1M out)
  const costUsd = Number(((pt / 1_000_000) * 0.15 + (ct / 1_000_000) * 0.6).toFixed(6));

  return {
    prediction: parsed,
    modelServed: json.model ?? cfg.aiVisionModel,
    costUsd,
    latencyMs: Date.now() - startedAt,
    auditHash,
  };
}
