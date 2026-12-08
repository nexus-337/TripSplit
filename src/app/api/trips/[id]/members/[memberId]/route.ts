import { NextResponse } from "next/server";
import { updateMemberSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { updateTripMember } from "@/server/services/memberService";

export const dynamic = "force-dynamic";

export const PATCH = withTripRoute<{ id: string; memberId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseJsonBody(request, updateMemberSchema);
    const workspace = await updateTripMember(params.id, params.memberId, input, auth);
    return NextResponse.json(workspace);
  },
  ["memberId"],
);
