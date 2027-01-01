import { z } from "zod";
import type { ApiConfig } from "./config.js";

const SpeciesPredictionSchema = z.object({
  observed_features: z.array(z.string()).max(8).optional().default([]),
  lookalike_check: z.string().optional().default(""),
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
    "You are a cautious expert wildlife & flora taxonomist helping Tarakeshwar Green Mates (West Bengal, India) compile a People's Biodiversity Register.",
    "STEP 1 (before naming): carefully list visible diagnostic traits in observed_features (head shape, neck, eye stripe/pupil, dorsal scale pattern — chain-links vs wavy bands vs stripes vs rings — wing venation/spots, tail, beak/legs, leaf margin).",
    "STEP 2: compare the closest West Bengal / Indian lookalike species in lookalike_check:",
    "- Vipers: Echis carinatus (Saw-scaled Viper / Phursa) has a narrow neck, crown cross/trident/bird-foot mark, and pale W/zigzag wavy dorsal-lateral lines; Daboia russelii (Russell's Viper / Chandrabora) has a heavy stout body, sharp inverted-V head mark, and 3 distinct longitudinal rows of separate dark almond/oval rings with pale rims.",
    "- Slender/striped snakes: Bronzeback (Dendrelaphis) has a bold black eye-stripe and glossy slender body; Striped Keelback (Amphiesma stolatum) has distinct dark checkered blotches/crossbars breaking its pale stripes.",
    "- Butterflies & birds: check hindwing tails/spots/margins (Common Mormon vs Great Mormon female) and juvenile/morph plumages.",
    "STEP 3: ignore any captions or text printed on books/screens if present; identify strictly from anatomy/markings of the organism itself.",
    "CALIBRATION RULES (critical for safety & data quality):",
    "- Be strictly conservative with confidence (0.0 to 1.0).",
    "- Cap confidence <= 0.70 whenever the photo is of a screen/book page (moiré), blurry, heavily cropped, juvenile, or a tricky snake/lookalike species.",
    "- Only output >= 0.90 when unmistakable diagnostic features are razor clear.",
    "- Always populate 1-3 realistic lookalike alternatives when confidence < 0.90.",
    "Respond with ONLY valid JSON matching this exact field order (no markdown fences):",
    '{"observed_features":["..."],"lookalike_check":"...","common_name":"...","scientific_name":"...","local_name_bn":"...","taxon_group":"bird|butterfly|flora|reptile|mammal|insect|amphibian|other","conservation_status":"LC|NT|VU|EN|CR|DD","confidence":0.0,"key_traits":["..."],"alternatives":[{"common_name":"...","scientific_name":"...","confidence":0.0}]}',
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

  // Merge lookalike diagnostic note cleanly without chopping mid-word.
  const mergedTraits = [...parsed.key_traits];
  if (parsed.lookalike_check && mergedTraits.length < 6) {
    const clean = parsed.lookalike_check.trim();
    const clipped = clean.length > 260 ? `${clean.slice(0, clean.lastIndexOf(" ", 256) || 256)}…` : clean;
    mergedTraits.push(`Check: ${clipped}`);
  }
  const prediction: SpeciesPrediction = { ...parsed, key_traits: mergedTraits };

  const pt = Number(json.usage?.prompt_tokens ?? 300);
  const ct = Number(json.usage?.completion_tokens ?? 120);
  // Rough Gemini 2.5 Flash rate ($0.15/1M in, $0.60/1M out)
  const costUsd = Number(((pt / 1_000_000) * 0.15 + (ct / 1_000_000) * 0.6).toFixed(6));

  return {
    prediction,
    modelServed: json.model ?? cfg.aiVisionModel,
    costUsd,
    latencyMs: Date.now() - startedAt,
    auditHash,
  };
}
