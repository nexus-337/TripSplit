import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractGeminiCandidateJsonText,
  generateStopGuideWithFallback,
  parseValidatedGeminiGuide,
  resolveGeminiModels,
} from "../src/server/services/aiService";

describe("aiService Gemini stop guide generation & fallback", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  });

  it("resolves active default Gemini models and validates GEMINI_MODEL overrides", () => {
    expect(resolveGeminiModels(undefined)).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
    ]);
    expect(resolveGeminiModels("gemini-3.5-flash")).toEqual([
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
    ]);
    expect(resolveGeminiModels("../evil/path")).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash",
    ]);
  });

  it("extracts non-thought JSON text and strips markdown fences cleanly", () => {
    const raw = extractGeminiCandidateJsonText({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: "thinking about Jaipur..." },
              {
                text: '```json\n{"travelSummary":"Arriving by train.","placesToVisit":["Amber Fort","Hawa Mahal"],"localFoods":["Dal Baati","Ghevar"],"practicalTips":["Start early.","Carry water."]}\n```',
              },
            ],
          },
        },
      ],
    });
    expect(raw).not.toBeNull();
    const parsed = parseValidatedGeminiGuide(raw ?? "");
    expect(parsed).toMatchObject({
      travelSummary: "Arriving by train.",
      placesToVisit: ["Amber Fort", "Hawa Mahal"],
    });
  });

  it("calls gemini-3.5-flash-lite first and falls back to gemini-3.5-flash on 404/503", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.GEMINI_MODEL;

    const urls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("gemini-3.5-flash-lite")) {
        return new Response(JSON.stringify({ error: { code: 503 } }), {
          status: 503,
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      travelSummary: "Scenic arrival in Pushkar from Ajmer.",
                      placesToVisit: ["Pushkar Lake", "Brahma Temple"],
                      localFoods: ["Malpua", "Dal Baati"],
                      practicalTips: ["Wear slip-on shoes.", "Visit ghats at sunset."],
                      extraUncappedCheck: "ignored",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const guide = await generateStopGuideWithFallback({
      stopId: "stop-1",
      stopName: "Pushkar",
      previousStopName: "Ajmer",
      travelMode: "CAR",
    });

    expect(guide.source).toBe("gemini");
    expect(guide.travelSummary).toContain("Pushkar");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/models/gemini-3.5-flash-lite:generateContent");
    expect(urls[1]).toContain("/models/gemini-3.5-flash:generateContent");
  });

  it("stops retrying on 401/403 auth failure and returns curated fallback", async () => {
    process.env.GEMINI_API_KEY = "bad-key";
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async () => new Response("Unauthorized", { status: 401 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const guide = await generateStopGuideWithFallback({
      stopId: "stop-jaipur",
      stopName: "Jaipur",
      previousStopName: "Delhi",
      travelMode: "TRAIN",
    });

    expect(guide.source).toBe("curated");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns curated fallback when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const guide = await generateStopGuideWithFallback({
      stopId: "stop-1",
      stopName: "Jaipur",
    });

    expect(guide.source).toBe("curated");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
