import { NextResponse } from "next/server";
import { updateExpenseSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import {
  deleteExpense,
  updateExpense,
} from "@/server/services/expenseService";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; expenseId: string }> },
) {
  try {
    const { id, expenseId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(expenseId, "expense ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, updateExpenseSchema);
    const workspace = await updateExpense(id, expenseId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; expenseId: string }> },
) {
  try {
    const { id, expenseId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(expenseId, "expense ID");
    const auth = await readAuthContext(request, id);
    const workspace = await deleteExpense(id, expenseId, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
