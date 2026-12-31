import sharp from "sharp";

/**
 * Computes a 64-bit difference hash (dHash) as a 16-char lowercase hex string.
 * Resizes to 9x8 grayscale and compares adjacent horizontal pixels (64 bits total).
 */
export async function computeDHash(input: Buffer): Promise<string> {
  const { data, info } = await sharp(input)
    .rotate()
    .toColourspace("b-w")
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    const rowOffset = y * 9 * ch;
    for (let x = 0; x < 8; x++) {
      const left = data[rowOffset + x * ch];
      const right = data[rowOffset + (x + 1) * ch];
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, "0");
}

/**
 * Computes Hamming distance between two 16-char hex dHashes (0 = identical perceptual signature).
 */
export function hammingDistanceHex(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b || a.length !== b.length) return 64;
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let dist = 0;
  while (diff > 0n) {
    diff &= diff - 1n;
    dist += 1;
  }
  return dist;
}
