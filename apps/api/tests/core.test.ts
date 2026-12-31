import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import { hashPassword, signSession, verifyPassword, verifySession } from "../src/auth.js";
import { computeDHash, hammingDistanceHex } from "../src/dhash.js";
import { csvEscape, fuzzLatLng, isSensitiveStatus } from "../src/geo.js";

describe("green-mates-field API core helpers", () => {
  it("hashes and verifies passwords with scrypt", () => {
    const h = hashPassword("CorrectHorseBattery!");
    assert.ok(h.startsWith("scrypt:"));
    assert.equal(verifyPassword("CorrectHorseBattery!", h), true);
    assert.equal(verifyPassword("WrongPassword", h), false);
  });

  it("signs and verifies session cookies and rejects tampered tokens", () => {
    const tok = signSession({ uid: "u1", email: "a@b.org", name: "Alice", role: "reviewer" }, "super-secret-key");
    const ok = verifySession(tok, "super-secret-key");
    assert.equal(ok?.uid, "u1");
    assert.equal(ok?.role, "reviewer");
    assert.equal(verifySession(tok, "wrong-secret"), null);
    assert.equal(verifySession(tok + "x", "super-secret-key"), null);
  });

  it("fuzzes GPS coordinates for sensitive species to ~1.6km grid", () => {
    assert.equal(isSensitiveStatus("VU"), true);
    assert.equal(isSensitiveStatus("EN"), true);
    assert.equal(isSensitiveStatus("NT"), true);
    assert.equal(isSensitiveStatus("LC"), false);

    const exact = fuzzLatLng(22.88512, 88.01478, false);
    assert.equal(exact.fuzzed, false);
    assert.equal(exact.lat, 22.88512);

    const fuzzed = fuzzLatLng(22.88512, 88.01478, true);
    assert.equal(fuzzed.fuzzed, true);
    assert.ok(Math.abs(fuzzed.lat - 22.88512) < 0.015);
    assert.ok(Math.abs(fuzzed.lng - 88.01478) < 0.015);
  });

  it("prevents CSV formula injection during PBR export", () => {
    assert.equal(csvEscape("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(csvEscape('Bird, "Common"'), '"Bird, ""Common"""');
    assert.equal(csvEscape("Halcyon smyrnensis"), "Halcyon smyrnensis");
  });

  it("computes perceptual dHash identical for resized copies and distinct for flipped gradients", async () => {
    const w = 64;
    const h = 64;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3;
        const val = Math.min(255, Math.round((x / w) * 200 + (y / h) * 55));
        raw[i] = val;
        raw[i + 1] = val;
        raw[i + 2] = val;
      }
    }
    const gradA = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const gradASmall = await sharp(gradA).resize(32, 32).webp({ quality: 80 }).toBuffer();
    const gradB = await sharp(gradA).flop().png().toBuffer();

    const hA = await computeDHash(gradA);
    const hASmall = await computeDHash(gradASmall);
    const hB = await computeDHash(gradB);

    assert.equal(hA.length, 16);
    assert.ok(hammingDistanceHex(hA, hASmall) <= 2, `expected near-identical resized hash, got ${hammingDistanceHex(hA, hASmall)}`);
    assert.ok(hammingDistanceHex(hA, hB) >= 32, `expected distinct mirrored hash, got ${hammingDistanceHex(hA, hB)}`);
  });
});
