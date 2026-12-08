import { eq } from "drizzle-orm";
import type { PlaceSuggestionDTO } from "@/contracts/types";
import { getDb, schema } from "@/server/db";

export interface Coordinates {
  lat: number;
  lng: number;
}

const KNOWN_CITIES: Array<{
  key: string;
  shortName: string;
  subtitle: string;
  lat: number;
  lng: number;
}> = [
  { key: "delhi", shortName: "Delhi", subtitle: "National Capital Territory, India", lat: 28.6139, lng: 77.209 },
  { key: "new delhi", shortName: "New Delhi", subtitle: "Delhi, India", lat: 28.6139, lng: 77.209 },
  { key: "jaipur", shortName: "Jaipur", subtitle: "Rajasthan, India", lat: 26.9124, lng: 75.7873 },
  { key: "ajmer", shortName: "Ajmer", subtitle: "Rajasthan, India", lat: 26.4499, lng: 74.6399 },
  { key: "pushkar", shortName: "Pushkar", subtitle: "Rajasthan, India", lat: 26.4897, lng: 74.5511 },
  { key: "udaipur", shortName: "Udaipur", subtitle: "Rajasthan, India", lat: 24.5854, lng: 73.7125 },
  { key: "jodhpur", shortName: "Jodhpur", subtitle: "Rajasthan, India", lat: 26.2389, lng: 73.0243 },
  { key: "jaisalmer", shortName: "Jaisalmer", subtitle: "Rajasthan, India", lat: 26.9157, lng: 70.9083 },
  { key: "bundi", shortName: "Bundi", subtitle: "Rajasthan, India", lat: 25.4305, lng: 75.6499 },
  { key: "chittorgarh", shortName: "Chittorgarh", subtitle: "Rajasthan, India", lat: 24.8887, lng: 74.6269 },
  { key: "kota", shortName: "Kota", subtitle: "Rajasthan, India", lat: 25.2138, lng: 75.8648 },
  { key: "mount abu", shortName: "Mount Abu", subtitle: "Rajasthan, India", lat: 24.5926, lng: 72.7156 },
  { key: "bikaner", shortName: "Bikaner", subtitle: "Rajasthan, India", lat: 28.0229, lng: 73.3119 },
  { key: "agra", shortName: "Agra", subtitle: "Uttar Pradesh, India", lat: 27.1767, lng: 78.0081 },
  { key: "mumbai", shortName: "Mumbai", subtitle: "Maharashtra, India", lat: 19.076, lng: 72.8777 },
  { key: "goa", shortName: "Goa", subtitle: "India", lat: 15.2993, lng: 74.124 },
  { key: "bengaluru", shortName: "Bengaluru", subtitle: "Karnataka, India", lat: 12.9716, lng: 77.5946 },
  { key: "bangalore", shortName: "Bangalore", subtitle: "Karnataka, India", lat: 12.9716, lng: 77.5946 },
  { key: "patna", shortName: "Patna", subtitle: "Bihar, India", lat: 25.5941, lng: 85.1376 },
  { key: "kolkata", shortName: "Kolkata", subtitle: "West Bengal, India", lat: 22.5726, lng: 88.3639 },
  { key: "varanasi", shortName: "Varanasi", subtitle: "Uttar Pradesh, India", lat: 25.3176, lng: 82.9739 },
  { key: "rishikesh", shortName: "Rishikesh", subtitle: "Uttarakhand, India", lat: 30.0869, lng: 78.2676 },
  { key: "manali", shortName: "Manali", subtitle: "Himachal Pradesh, India", lat: 32.2432, lng: 77.1892 },
  { key: "shimla", shortName: "Shimla", subtitle: "Himachal Pradesh, India", lat: 31.1048, lng: 77.1734 },
  { key: "leh", shortName: "Leh", subtitle: "Ladakh, India", lat: 34.1526, lng: 77.5771 },
  { key: "kochi", shortName: "Kochi", subtitle: "Kerala, India", lat: 9.9312, lng: 76.2673 },
  { key: "munnar", shortName: "Munnar", subtitle: "Kerala, India", lat: 10.0889, lng: 77.0595 },
  { key: "darjeeling", shortName: "Darjeeling", subtitle: "West Bengal, India", lat: 27.041, lng: 88.2663 },
  { key: "gangtok", shortName: "Gangtok", subtitle: "Sikkim, India", lat: 27.3314, lng: 88.6138 },
  { key: "hyderabad", shortName: "Hyderabad", subtitle: "Telangana, India", lat: 17.385, lng: 78.4867 },
  { key: "chennai", shortName: "Chennai", subtitle: "Tamil Nadu, India", lat: 13.0827, lng: 80.2707 },
  { key: "pune", shortName: "Pune", subtitle: "Maharashtra, India", lat: 18.5204, lng: 73.8567 },
  { key: "dubai", shortName: "Dubai", subtitle: "United Arab Emirates", lat: 25.2048, lng: 55.2708 },
  { key: "bangkok", shortName: "Bangkok", subtitle: "Thailand", lat: 13.7563, lng: 100.5018 },
  { key: "singapore", shortName: "Singapore", subtitle: "Singapore", lat: 1.3521, lng: 103.8198 },
  { key: "tokyo", shortName: "Tokyo", subtitle: "Japan", lat: 35.6762, lng: 139.6503 },
  { key: "london", shortName: "London", subtitle: "United Kingdom", lat: 51.5072, lng: -0.1276 },
  { key: "paris", shortName: "Paris", subtitle: "France", lat: 48.8566, lng: 2.3522 },
  { key: "new york", shortName: "New York", subtitle: "United States", lat: 40.7128, lng: -74.006 },
  { key: "bali", shortName: "Bali", subtitle: "Indonesia", lat: -8.3405, lng: 115.092 },
];

const KNOWN_CITY_MAP = new Map(KNOWN_CITIES.map((c) => [c.key, c]));

export function lookupStaticCoordinates(placeName: string): Coordinates | null {
  const normalized = placeName.trim().toLowerCase();
  const exact = KNOWN_CITY_MAP.get(normalized);
  if (exact) return { lat: exact.lat, lng: exact.lng };
  const cityToken = normalized.split(",")[0]?.trim();
  const tokenHit = cityToken ? KNOWN_CITY_MAP.get(cityToken) : undefined;
  if (tokenHit) return { lat: tokenHit.lat, lng: tokenHit.lng };
  return null;
}

/**
 * Autocomplete place suggestions backed by curated cities + Photon (OSM) + Nominatim fallback.
 * Never reads or writes session cookies so Vercel CDN can cache responses safely.
 */
export async function suggestPlaces(rawQuery: string): Promise<PlaceSuggestionDTO[]> {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2) return [];

  const staticMatches: PlaceSuggestionDTO[] = KNOWN_CITIES.filter((c) =>
    c.key.startsWith(q) || c.shortName.toLowerCase().includes(q),
  )
    .slice(0, 4)
    .map((c) => ({
      shortName: c.shortName,
      subtitle: c.subtitle,
      displayName: `${c.shortName}, ${c.subtitle}`,
      lat: c.lat,
      lng: c.lng,
    }));

  const userAgent =
    process.env.GEOCODER_USER_AGENT?.trim() ||
    "TripSplit/1.0 (https://github.com/tripsplit/tripsplit)";

  const liveSuggestions: PlaceSuggestionDTO[] = [];

  try {
    const photonRes = await fetch(
      `https://photon.komoot.io/api/?limit=6&lang=en&q=${encodeURIComponent(q)}`,
      {
        headers: { "User-Agent": userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(3500),
      },
    );
    if (photonRes.ok) {
      const geo = (await photonRes.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            name?: string;
            city?: string;
            state?: string;
            country?: string;
          };
        }>;
      };
      for (const f of geo.features ?? []) {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length !== 2) continue;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const p = f.properties ?? {};
        const shortName = p.name || p.city || q;
        const subtitleParts = [p.city !== shortName ? p.city : null, p.state, p.country].filter(
          Boolean,
        );
        const subtitle = subtitleParts.join(", ");
        liveSuggestions.push({
          shortName,
          subtitle,
          displayName: subtitle ? `${shortName}, ${subtitle}` : shortName,
          lat,
          lng,
        });
      }
    }
  } catch {
    // Fall through to Nominatim if Photon times out
  }

  if (liveSuggestions.length === 0 && staticMatches.length < 3) {
    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        {
          headers: { "User-Agent": userAgent, Accept: "application/json" },
          signal: AbortSignal.timeout(3500),
        },
      );
      if (nomRes.ok) {
        const items = (await nomRes.json()) as Array<{
          lat: string;
          lon: string;
          display_name?: string;
        }>;
        for (const item of items) {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const parts = (item.display_name ?? q).split(",").map((s) => s.trim());
          const shortName = parts[0] || q;
          const subtitle = parts.slice(1, 4).join(", ");
          liveSuggestions.push({
            shortName,
            subtitle,
            displayName: item.display_name ?? shortName,
            lat,
            lng,
          });
        }
      }
    } catch {
      // Static matches still return gracefully
    }
  }

  const seen = new Set<string>();
  const combined: PlaceSuggestionDTO[] = [];
  for (const item of [...staticMatches, ...liveSuggestions]) {
    const dedupeKey = `${item.shortName.toLowerCase()}|${item.lat.toFixed(2)}|${item.lng.toFixed(2)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    combined.push(item);
    if (combined.length >= 6) break;
  }

  return combined;
}

const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function geocodeStopName(
  placeName: string,
): Promise<Coordinates | null> {
  const staticHit = lookupStaticCoordinates(placeName);
  if (staticHit) {
    return staticHit;
  }

  const queryKey = placeName.trim().toLowerCase();
  if (!queryKey) return null;

  const db = getDb();
  try {
    const cached = await db
      .select()
      .from(schema.geocodeCache)
      .where(eq(schema.geocodeCache.queryKey, queryKey))
      .limit(1);
    if (
      cached.length > 0 &&
      Date.now() - cached[0].updatedAt.getTime() < GEOCODE_CACHE_TTL_MS
    ) {
      return { lat: cached[0].lat, lng: cached[0].lng };
    }
  } catch {
    // Non-fatal
  }

  const suggestions = await suggestPlaces(placeName);
  const best = suggestions[0];
  if (!best) return null;

  try {
    await db
      .insert(schema.geocodeCache)
      .values({
        queryKey,
        displayName: best.displayName,
        lat: best.lat,
        lng: best.lng,
      })
      .onConflictDoUpdate({
        target: schema.geocodeCache.queryKey,
        set: {
          displayName: best.displayName,
          lat: best.lat,
          lng: best.lng,
          updatedAt: new Date(),
        },
      });
  } catch {
    // Cache failure non-fatal
  }

  return { lat: best.lat, lng: best.lng };
}
