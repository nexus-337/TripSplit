import { NextResponse } from "next/server";
import {
  DEMO_ACTOR_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  res.cookies.delete(DEMO_ACTOR_COOKIE_NAME);
  return res;
}
