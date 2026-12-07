import { NextResponse } from "next/server";
import { handleApiError } from "@/server/http/routeHandler";
import { suggestPlaces } from "@/server/services/geocodeService";

export const dynamic = "force-dynamic";

/**
 * Public, cookie-free place autocomplete endpoint so Vercel's CDN can cache
 * normalized lowercase queries across invocations without Vary: Cookie / Set-Cookie.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const raw = (searchParams.get("q") ?? "").trim().toLowerCase();

    if (raw.length < 2 || raw.length > 100) {
      return NextResponse.json(
        { suggestions: [] },
        {
          headers: {
            "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        },
      );
    }

    const suggestions = await suggestPlaces(raw);
    return NextResponse.json(
      { suggestions },
      {
        headers: {
          "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
        },
      },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
