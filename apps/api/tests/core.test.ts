import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashPassword, signSession, verifyPassword, verifySession } from "../src/auth.js";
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
});
