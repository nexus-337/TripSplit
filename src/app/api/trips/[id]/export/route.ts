import { NextResponse } from "next/server";
import { withTripRoute } from "@/server/http/routeHandler";
import { buildExpensesCsv } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export const GET = withTripRoute(async ({ params, auth }) => {
  const { filename, csv } = await buildExpensesCsv(params.id, auth);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
    },
  });
});
