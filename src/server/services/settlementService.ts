import { and, eq, isNull } from "drizzle-orm";
import { isValidUuid, type RecordSettlementInput } from "@/contracts/schemas";
import type { AnalyticsDTO, TripWorkspaceDTO } from "@/contracts/types";
import { formatCurrency, minorToMajorString } from "@/domain/currency";
import { computeTripAnalytics } from "@/domain/finance";
import { getDb, schema } from "@/server/db";
import { AppError } from "./errors";
import {
  type AuthContext,
  bumpTripVersions,
  loadTripFinancialSnapshot,
  loadTripWorkspaceDTO,
  recordActivity,
  requireTripAndMember,
} from "./helpers";

export async function getTripAnalytics(
  tripId: string,
  auth: AuthContext,
): Promise<AnalyticsDTO> {
  const snapshot = await loadTripFinancialSnapshot(tripId, auth);
  return computeTripAnalytics({
    trip: snapshot.trip,
    members: snapshot.members,
    stops: snapshot.stops,
    expenses: snapshot.expenses,
    settlementPayments: snapshot.settlementPayments,
    categoryBudgets: snapshot.categoryBudgets,
  });
}

export async function recordSettlementPayment(
  tripId: string,
  input: RecordSettlementInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );

    if (
      !permissions.canRecordSettlement({
        fromMemberId: input.fromMemberId,
        toMemberId: input.toMemberId,
      })
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to mark this settlement transfer as paid.",
      );
    }

    if (input.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(schema.settlementPayments)
        .where(
          and(
            eq(schema.settlementPayments.tripId, tripId),
            eq(schema.settlementPayments.idempotencyKey, input.idempotencyKey),
          ),
        )
        .limit(1);
      if (existing) {
        const samePayload =
          existing.fromMemberId === input.fromMemberId &&
          existing.toMemberId === input.toMemberId &&
          existing.amountMinor === input.amountMinor &&
          (existing.note ?? null) === (input.note ?? null);
        if (!samePayload) {
          throw new AppError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "This settlement idempotency key was already used with different details.",
          );
        }
        return;
      }
    }

    const members = await tx
      .select()
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, tripId));
    const fromMember = members.find((m) => m.id === input.fromMemberId);
    const toMember = members.find((m) => m.id === input.toMemberId);

    if (!fromMember || !toMember) {
      throw new AppError(
        400,
        "INVALID_SETTLEMENT_MEMBERS",
        "Both payer and recipient must belong to this trip",
      );
    }

    const [created] = await tx
      .insert(schema.settlementPayments)
      .values({
        tripId,
        fromMemberId: input.fromMemberId,
        toMemberId: input.toMemberId,
        amountMinor: input.amountMinor,
        recordedByMemberId: actor.id,
        note: input.note ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      return;
    }

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "SETTLEMENT_RECORDED",
      summary: `${fromMember.displayName} settled ${formatCurrency(input.amountMinor, trip.baseCurrency as AnalyticsDTO["baseCurrency"])} to ${toMember.displayName}`,
      involvedMemberIds: [actor.id, input.fromMemberId, input.toMemberId],
      metadata: {
        kind: "SETTLEMENT",
        event: "PAID",
        paymentId: created.id,
        amountMinor: input.amountMinor,
        fromMemberId: input.fromMemberId,
        fromName: fromMember.displayName,
        toMemberId: input.toMemberId,
        toName: toMember.displayName,
      },
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function voidSettlementPayment(
  tripId: string,
  paymentId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(paymentId)) {
    throw new AppError(400, "INVALID_ID", "Invalid payment ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );

    const [payment] = await tx
      .select()
      .from(schema.settlementPayments)
      .where(
        and(
          eq(schema.settlementPayments.id, paymentId),
          eq(schema.settlementPayments.tripId, tripId),
        ),
      )
      .limit(1);

    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Settlement record not found");
    }

    if (
      !permissions.canVoidSettlement({
        fromMemberId: payment.fromMemberId,
        toMemberId: payment.toMemberId,
        recordedByMemberId: payment.recordedByMemberId,
      })
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to undo this settlement record.",
      );
    }

    if (payment.voidedAt) return;

    const members = await tx
      .select({
        id: schema.tripMembers.id,
        displayName: schema.tripMembers.displayName,
      })
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, tripId));
    const fromName =
      members.find((m) => m.id === payment.fromMemberId)?.displayName ?? "Member";
    const toName =
      members.find((m) => m.id === payment.toMemberId)?.displayName ?? "Member";

    const voided = await tx
      .update(schema.settlementPayments)
      .set({ voidedAt: new Date() })
      .where(
        and(
          eq(schema.settlementPayments.id, paymentId),
          eq(schema.settlementPayments.tripId, tripId),
          isNull(schema.settlementPayments.voidedAt),
        ),
      )
      .returning({ id: schema.settlementPayments.id });

    if (voided.length === 0) return;

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "SETTLEMENT_VOIDED",
      summary: `${actor.displayName} reversed a recorded settlement of ${formatCurrency(payment.amountMinor, trip.baseCurrency as AnalyticsDTO["baseCurrency"])}`,
      involvedMemberIds: [actor.id, payment.fromMemberId, payment.toMemberId],
      metadata: {
        kind: "SETTLEMENT",
        event: "VOIDED",
        paymentId: payment.id,
        amountMinor: payment.amountMinor,
        fromMemberId: payment.fromMemberId,
        fromName,
        toMemberId: payment.toMemberId,
        toName,
      },
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function buildExpensesCsv(
  tripId: string,
  auth: AuthContext,
): Promise<{ filename: string; csv: string }> {
  const snapshot = await loadTripFinancialSnapshot(tripId, auth);
  const memberName = new Map(snapshot.members.map((m) => [m.id, m.displayName]));
  const stopName = new Map(snapshot.stops.map((s) => [s.id, s.name]));

  const headers = [
    "Date",
    "Title",
    "Category",
    "Stop",
    "Paid By",
    `Amount (${snapshot.trip.baseCurrency})`,
    "Original Amount",
    "Original Currency",
    "Split Type",
    "Split Breakdown",
    "Advance Fixed",
    "Notes",
  ];

  const rows = snapshot.expenses.map((exp) => {
    const splitSummary = exp.splits
      .map(
        (s) =>
          `${memberName.get(s.memberId) ?? "Member"}: ${minorToMajorString(s.shareAmountMinor, snapshot.trip.baseCurrency)}`,
      )
      .join(" | ");

    return [
      exp.incurredAt,
      exp.title,
      exp.category,
      exp.stopId ? (stopName.get(exp.stopId) ?? "") : "",
      memberName.get(exp.paidByMemberId) ?? "Unknown",
      minorToMajorString(exp.amountMinor, snapshot.trip.baseCurrency),
      minorToMajorString(exp.originalAmountMinor, exp.originalCurrency),
      exp.originalCurrency,
      exp.splitType,
      splitSummary,
      exp.isAdvanceFixed ? "Yes" : "No",
      exp.notes ?? "",
    ]
      .map((cell) => escapeCsvCell(String(cell)))
      .join(",");
  });

  const slug = snapshot.trip.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  return {
    filename: `${slug || "tripsplit"}-expenses.csv`,
    csv: [headers.join(","), ...rows].join("\n"),
  };
}
