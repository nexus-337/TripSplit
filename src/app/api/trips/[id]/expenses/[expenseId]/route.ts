import { NextResponse } from "next/server";
import { updateExpenseSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import {
  deleteExpense,
  updateExpense,
} from "@/server/services/expenseService";

export const dynamic = "force-dynamic";

export const PATCH = withTripRoute<{ id: string; expenseId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseJsonBody(request, updateExpenseSchema);
    const workspace = await updateExpense(params.id, params.expenseId, input, auth);
    return NextResponse.json(workspace);
  },
  ["expenseId"],
);

export const DELETE = withTripRoute<{ id: string; expenseId: string }>(
  async ({ params, auth }) => {
    const workspace = await deleteExpense(params.id, params.expenseId, auth);
    return NextResponse.json(workspace);
  },
  ["expenseId"],
);
