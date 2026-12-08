import { NextResponse } from "next/server";
import { createExpenseSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { createExpense } from "@/server/services/expenseService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, createExpenseSchema);
  const workspace = await createExpense(params.id, input, auth);
  return NextResponse.json(workspace, { status: 201 });
});
