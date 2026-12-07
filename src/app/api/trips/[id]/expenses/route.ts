import { NextResponse } from "next/server";
import { createExpenseSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { createExpense } from "@/server/services/expenseService";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, createExpenseSchema);
    const workspace = await createExpense(id, input, auth);
    return NextResponse.json(workspace, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
