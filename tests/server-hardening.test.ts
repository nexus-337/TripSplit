import { describe, expect, it } from "vitest";
import {
  generateSecretLoginCode,
  MAX_DEMO_ACTOR_COOKIE_ENTRIES,
  normalizeSecretLoginCode,
  upsertBoundedDemoActorMap,
} from "../src/server/auth/session";
import { enforceRateLimit } from "../src/server/http/rateLimit";
import { handleApiError, requireUuidParam } from "../src/server/http/routeHandler";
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

  it("generates and normalizes cross-browser secret login codes", () => {
    const code = generateSecretLoginCode();
    expect(code).toMatch(/^TSK-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const compact = code.replace(/-/g, "").toLowerCase();
    expect(normalizeSecretLoginCode(`  ${compact}  `)).toBe(code);
    expect(normalizeSecretLoginCode(code.slice(4).toLowerCase())).toBe(code);
  });
});
