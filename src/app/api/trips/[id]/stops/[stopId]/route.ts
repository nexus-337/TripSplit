import { NextResponse } from "next/server";
import { deleteStopSchema, updateStopSchema } from "@/contracts/schemas";
import {
  parseDeletePayload,
  parseJsonBody,
  withTripRoute,
} from "@/server/http/routeHandler";
import { deleteStop, updateStop } from "@/server/services/stopService";

export const dynamic = "force-dynamic";

export const PATCH = withTripRoute<{ id: string; stopId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseJsonBody(request, updateStopSchema);
    const workspace = await updateStop(params.id, params.stopId, input, auth);
    return NextResponse.json(workspace);
  },
  ["stopId"],
);

export const DELETE = withTripRoute<{ id: string; stopId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseDeletePayload(request, deleteStopSchema);
    const workspace = await deleteStop(params.id, params.stopId, input, auth);
    return NextResponse.json(workspace);
  },
  ["stopId"],
);
