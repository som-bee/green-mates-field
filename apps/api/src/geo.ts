// Conservation GPS fuzzing: snap coordinates to ~0.015 deg (~1.6 km) grid cell so rare/threatened
// species locations are never exposed accurately on the public map.
export const FUZZ_GRID_DEG = 0.015;

export function snapCoord(val: number, grid = FUZZ_GRID_DEG): number {
  return Number((Math.round(val / grid) * grid).toFixed(4));
}

export function fuzzLatLng(lat: number, lng: number, sensitive: boolean): { lat: number; lng: number; fuzzed: boolean } {
  if (!sensitive) {
    return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), fuzzed: false };
  }
  return { lat: snapCoord(lat), lng: snapCoord(lng), fuzzed: true };
}

export function isSensitiveStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ["NT", "VU", "EN", "CR"].includes(status.toUpperCase());
}

export function csvEscape(val: unknown): string {
  const s = String(val ?? "");
  // Prevent CSV formula injection in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
