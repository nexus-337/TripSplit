import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSessionToken,
  decryptSecretLoginCode,
  encryptSecretLoginCode,
  generateSecretLoginCode,
  hashSecretLoginCode,
  MAX_DEMO_ACTOR_COOKIE_ENTRIES,
  normalizeSecretLoginCode,
  parseSignedDemoActorMap,
  signDemoActorMap,
  upsertBoundedDemoActorMap,
  verifySessionToken,
} from "../src/server/auth/session";
import { enforceRateLimit, getClientIp } from "../src/server/http/rateLimit";
import {
  assertSameOrigin,
  handleApiError,
  parseJsonBody,
  requireUuidParam,
} from "../src/server/http/routeHandler";
import { escapeCsvCell } from "../src/server/services/settlementService";

describe("server security & hardening utilities", () => {
  it("neutralizes CSV formula injection payloads cleanly", () => {
    expect(escapeCsvCell('=HYPERLINK("https://evil.example","Click")')).toBe(
      `"'=HYPERLINK(""https://evil.example"",""Click"")"`,
    );
    expect(escapeCsvCell("+1+1")).toBe("'+1+1");
    expect(escapeCsvCell("-cmd|' /C calc'!A0")).toBe("'-cmd|' /C calc'!A0");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(escapeCsvCell("\r=1+1")).toBe(`"'\r=1+1"`);
    expect(escapeCsvCell("Normal Dinner")).toBe("Normal Dinner");
  });

  it("rejects malformed UUID params and maps PG 22P02 errors to HTTP 400", async () => {
    expect(() => requireUuidParam("not-a-uuid", "trip ID")).toThrow();
    expect(requireUuidParam("11111111-1111-4111-8111-111111111111", "trip ID")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );

    const pgErr = Object.assign(new Error("query failed"), {
      cause: { code: "22P02" },
    });
    const res = handleApiError(pgErr);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_INPUT");
  });

  it("bounds demo actor cookie map entries to prevent 4KB cookie overflow", () => {
    let map: Record<string, string> = {};
    for (let i = 0; i < MAX_DEMO_ACTOR_COOKIE_ENTRIES + 8; i++) {
      const hex = i.toString(16).padStart(4, "0");
      const tripId = `11111111-1111-4111-8111-00000000${hex}`;
      const memberId = `22222222-2222-4222-8222-00000000${hex}`;
      map = upsertBoundedDemoActorMap(map, tripId, memberId);
    }
    // Also verify invalid keys/values are stripped
    map = upsertBoundedDemoActorMap(
      { ...map, badKey: "badVal" },
      "33333333-3333-4333-8333-000000000001",
      "44444444-4444-4444-8444-000000000001",
    );

    expect(Object.keys(map).length).toBe(MAX_DEMO_ACTOR_COOKIE_ENTRIES);
    expect("badKey" in map).toBe(false);
    expect(map["33333333-3333-4333-8333-000000000001"]).toBe(
      "44444444-4444-4444-8444-000000000001",
    );
  });

  it("enforces in-memory rate limits with HTTP 429 AppError", () => {
    const key = `test-limit-${Date.now()}`;
    enforceRateLimit({ key, limit: 2, windowMs: 60_000 });
    enforceRateLimit({ key, limit: 2, windowMs: 60_000 });
    expect(() => enforceRateLimit({ key, limit: 2, windowMs: 60_000 })).toThrow();
  });

  it("generates, encrypts, hashes, and normalizes cross-browser secret login codes", () => {
    const code = generateSecretLoginCode();
    expect(code).toMatch(/^TSK-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const compact = code.replace(/-/g, "").toLowerCase();
    expect(normalizeSecretLoginCode(`  ${compact}  `)).toBe(code);
    expect(normalizeSecretLoginCode(code.slice(4).toLowerCase())).toBe(code);

    const encrypted = encryptSecretLoginCode(code);
    expect(encrypted).not.toContain(code);
    expect(encrypted.startsWith("v2.")).toBe(true);
    expect(decryptSecretLoginCode(encrypted)).toBe(code);
    expect(() => decryptSecretLoginCode("v2.AA.AA.AA")).toThrow();
    expect(hashSecretLoginCode(compact)).toBe(hashSecretLoginCode(code));

    const signedCookie = signDemoActorMap({
      "11111111-1111-4111-8111-111111111111": "22222222-2222-4222-8222-222222222222",
    });
    expect(parseSignedDemoActorMap(signedCookie)).toEqual({
      "11111111-1111-4111-8111-111111111111": "22222222-2222-4222-8222-222222222222",
    });
    expect(parseSignedDemoActorMap(`${signedCookie}x`)).toEqual({});
    expect(
      parseSignedDemoActorMap('{"11111111-1111-4111-8111-111111111111":"22222222-2222-4222-8222-222222222222"}'),
    ).toEqual({});
  });

  it("verifies expiring versioned session tokens, client IP extraction, and JSON Content-Type", async () => {
    const token = createSessionToken("user-123", 3, 60);
    expect(verifySessionToken(token)).toMatchObject({
      userId: "user-123",
      tokenVersion: 3,
    });
    expect(verifySessionToken(createSessionToken("user-123", 1, -10))).toBeNull();
    expect(verifySessionToken(`${token}tampered`)).toBeNull();

    const prevPlatform = process.env.TRUSTED_PROXY_PLATFORM;
    try {
      delete process.env.TRUSTED_PROXY_PLATFORM;
      const untrustedVercelHeader = new Request("http://localhost/api/test", {
        headers: {
          "x-forwarded-for": "1.2.3.4, 198.51.100.22",
          "x-vercel-forwarded-for": "203.0.113.9",
        },
      });
      expect(getClientIp(untrustedVercelHeader)).toBe("198.51.100.22");

      process.env.TRUSTED_PROXY_PLATFORM = "vercel";
      expect(getClientIp(untrustedVercelHeader)).toBe("203.0.113.9");
    } finally {
      if (prevPlatform === undefined) delete process.env.TRUSTED_PROXY_PLATFORM;
      else process.env.TRUSTED_PROXY_PLATFORM = prevPlatform;
    }

    expect(() =>
      assertSameOrigin(
        new Request("https://tripsplit.app/api/trips", {
          method: "POST",
          headers: {
            host: "tripsplit.app",
            origin: "https://evil.tripsplit.app",
          },
        }),
      ),
    ).toThrow();

    const badContentReq = new Request("http://localhost/api/test", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: '{"x":1}',
    });
    await expect(
      parseJsonBody(badContentReq, z.object({ x: z.number() })),
    ).rejects.toMatchObject({ status: 415 });

    const dupErr = Object.assign(new Error("duplicate"), { cause: { code: "23505" } });
    expect(handleApiError(dupErr).status).toBe(409);
  });
});
