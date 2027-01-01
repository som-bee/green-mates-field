export type Tab = "capture" | "log" | "map" | "review" | "pbr" | "users";
export type ThemeMode = "dark" | "light";

export const HABITATS = [
  "wetland",
  "agricultural",
  "orchard",
  "woodland",
  "pond",
  "roadside",
  "urban",
  "other",
] as const;

export const TAXONS = [
  "all",
  "bird",
  "butterfly",
  "flora",
  "reptile",
  "mammal",
  "insect",
  "amphibian",
  "other",
] as const;

export const LOG_FILTERS = ["all", "VERIFIED", "AI_SUGGESTED", "NEEDS_REVIEW", "UPLOADED"] as const;

export interface AltCandidate {
  common_name: string;
  scientific_name: string;
  confidence: number;
}

export interface DuplicateMatch {
  sightingId: string;
  status: string;
  commonName: string;
  distance: number;
}

export interface OverrideDraft {
  common: string;
  sci: string;
  bn?: string;
  taxon: string;
}

export interface LightboxState {
  src: string;
  title?: string;
  subtitle?: string;
}

export function statusMeta(s: string): { cls: string; label: string } {
  switch (s) {
    case "VERIFIED":
      return { cls: "pill pill-ok", label: "Verified" };
    case "AI_SUGGESTED":
      return { cls: "pill pill-info", label: "AI Suggested" };
    case "NEEDS_REVIEW":
      return { cls: "pill pill-warn", label: "Needs Review" };
    case "AI_PROCESSING":
    case "UPLOADED":
      return { cls: "pill pill-warn", label: "Processing" };
    case "NEEDS_PHOTO":
      return { cls: "pill pill-bad", label: "Needs Photo" };
    case "REJECTED":
      return { cls: "pill pill-bad", label: "Rejected" };
    default:
      return { cls: "pill", label: s };
  }
}

export function confTone(pct: number): string {
  if (pct >= 85) return "conf-fill";
  if (pct >= 55) return "conf-fill mid";
  return "conf-fill low";
}

export function formatShortDate(iso: unknown): string {
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
