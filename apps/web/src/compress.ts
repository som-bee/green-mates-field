/**
 * Compresses field photos on-device before queueing into IndexedDB or uploading to R2.
 * Typical 8 MB phone photo shrinks to ~250-400 KB WebP/JPEG (max 1600px side).
 */
export async function compressPhoto(file: File, maxDim = 1600, quality = 0.82): Promise<{ blob: Blob; mimeType: "image/webp" | "image/jpeg" }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const tryType = (type: "image/webp" | "image/jpeg") =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

  let blob = await tryType("image/webp");
  let mimeType: "image/webp" | "image/jpeg" = "image/webp";
  if (!blob || blob.type !== "image/webp") {
    blob = await tryType("image/jpeg");
    mimeType = "image/jpeg";
  }
  if (!blob) throw new Error("Failed to compress photo");
  return { blob, mimeType };
}
