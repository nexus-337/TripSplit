import { and, eq } from "drizzle-orm";
import {
  isValidUuid,
  MAX_MONEY_MINOR,
  type CreateExpenseInput,
  type UpdateExpenseInput,
} from "@/contracts/schemas";
import type {
  ExpenseCategory,
  SupportedCurrency,
  TripWorkspaceDTO,
} from "@/contracts/types";
import { convertMinorToBase, formatCurrency } from "@/domain/currency";
import { evaluateMemberEligibility } from "@/domain/eligibility";
import { computeExpenseSplits } from "@/domain/finance";
import { getDb, schema } from "@/server/db";
import { AppError } from "./errors";
import {
  type AuthContext,
  bumpTripVersions,
  loadTripWorkspaceDTO,
  recordActivity,
  requireTripAndMember,
} from "./helpers";

function validateExpenseDomainInputs(params: {
  tripMembers: Array<typeof schema.tripMembers.$inferSelect>;
  tripStops: Array<{ id: string; orderIndex: number }>;
  tripBaseCurrency: SupportedCurrency;
  tripTimezone: string;
  canOverrideEligibility: boolean;
  input: CreateExpenseInput;
}) {
  const {
    tripMembers,
    tripStops,
    tripBaseCurrency,
    tripTimezone,
    canOverrideEligibility,
    input,
  } = params;

  const memberMap = new Map(tripMembers.map((m) => [m.id, m]));
  if (!memberMap.has(input.paidByMemberId)) {
    throw new AppError(400, "INVALID_PAYER", "Payer must be a member of this trip");
  }
  for (const p of input.participants) {
    if (!memberMap.has(p.memberId)) {
      throw new AppError(
        400,
        "INVALID_PARTICIPANT",
        "All split participants must be members of this trip",
      );
    }
  }

  const stopOrderById = new Map(tripStops.map((s) => [s.id, s.orderIndex]));
  let expenseStopOrderIndex: number | null = null;
  if (input.stopId) {
    const order = stopOrderById.get(input.stopId);
    if (order === undefined) {
      throw new AppError(
        400,
        "INVALID_STOP",
        "Selected stop does not belong to this trip",
      );
    }
    expenseStopOrderIndex = order;
  }

  // Enforce Admin-only override if explicitly including an out-of-window member
  for (const p of input.participants) {
    const m = memberMap.get(p.memberId)!;
    const eligibility = evaluateMemberEligibility(
      {
        id: m.id,
        joinedAt: m.joinedAt.toISOString(),
        leftAt: m.leftAt ? m.leftAt.toISOString() : null,
        entryStopId: m.entryStopId,
        exitStopId: m.exitStopId,
      },
      {
        incurredAt: input.incurredAt,
        incurredPrecision: input.incurredPrecision,
        timeZone: tripTimezone,
        expenseStopOrderIndex,
        stopOrderById,
      },
    );

    if (!eligibility.eligible && !canOverrideEligibility) {
      throw new AppError(
        403,
        "ADMIN_OVERRIDE_REQUIRED",
        `Only an active Trip Admin can explicitly include ${m.displayName} (${eligibility.reason === "JOINED_LATER" ? "joined later" : "left early"}).`,
      );
    }
  }

  const amountMinor = convertMinorToBase({
    originalAmountMinor: input.originalAmountMinor,
    originalCurrency: input.originalCurrency,
    baseCurrency: tripBaseCurrency,
    fxRateMicros:
      input.originalCurrency === tripBaseCurrency ? 1_000_000 : input.fxRateMicros,
  });

  if (amountMinor <= 0) {
    throw new AppError(
      400,
      "AMOUNT_TOO_SMALL",
      "Converted base currency amount must be greater than zero",
    );
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor > MAX_MONEY_MINOR) {
    throw new AppError(
      400,
      "AMOUNT_TOO_LARGE",
      "Converted base currency amount exceeds maximum supported limit",
    );
  }

  let computedSplits;
  try {
    computedSplits = computeExpenseSplits({
      totalAmountMinor: amountMinor,
      splitType: input.splitType,
      participants: input.participants.map((p) => {
        const m = memberMap.get(p.memberId)!;
        const elig = evaluateMemberEligibility(
          {
            id: m.id,
            joinedAt: m.joinedAt.toISOString(),
            leftAt: m.leftAt ? m.leftAt.toISOString() : null,
            entryStopId: m.entryStopId,
            exitStopId: m.exitStopId,
          },
          {
            incurredAt: input.incurredAt,
            incurredPrecision: input.incurredPrecision,
            timeZone: tripTimezone,
            expenseStopOrderIndex,
            stopOrderById,
          },
        );
        return {
          ...p,
          isAdminOverride: !elig.eligible,
        };
      }),
    });
  } catch (err) {
    throw new AppError(
      400,
      "INVALID_SPLIT",
      err instanceof Error ? err.message : "Invalid expense split configuration",
    );
  }

  return { amountMinor, computedSplits };
}

export async function createExpense(
  tripId: string,
  input: CreateExpenseInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canCreateExpense) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You do not have permission to add expenses on this trip.",
      );
    }

    const [tripMembers, tripStops] = await Promise.all([
      tx
        .select()
        .from(schema.tripMembers)
        .where(eq(schema.tripMembers.tripId, tripId)),
      tx
        .select({
          id: schema.routeStops.id,
          orderIndex: schema.routeStops.orderIndex,
        })
        .from(schema.routeStops)
        .where(eq(schema.routeStops.tripId, tripId)),
    ]);

    const baseCurrency = trip.baseCurrency as SupportedCurrency;
    const { amountMinor, computedSplits } = validateExpenseDomainInputs({
      tripMembers,
      tripStops,
      tripBaseCurrency: baseCurrency,
      tripTimezone: trip.timezone,
      canOverrideEligibility: permissions.canOverrideEligibility,
      input,
    });

    const [created] = await tx
      .insert(schema.expenses)
      .values({
        tripId,
        title: input.title,
        category: input.category,
        amountMinor,
        originalAmountMinor: input.originalAmountMinor,
        originalCurrency: input.originalCurrency,
        fxRateMicros:
          input.originalCurrency === baseCurrency ? 1_000_000 : input.fxRateMicros,
        incurredAt: new Date(input.incurredAt),
        incurredPrecision: input.incurredPrecision,
        isAdvanceFixed: input.isAdvanceFixed,
        paidByMemberId: input.paidByMemberId,
        splitType: input.splitType,
        stopId: input.stopId ?? null,
        notes: input.notes ?? null,
        createdByMemberId: actor.id,
      })
      .returning();

    await tx.insert(schema.expenseSplits).values(
      computedSplits.map((s) => ({
        expenseId: created.id,
        memberId: s.memberId,
        shareAmountMinor: s.shareAmountMinor,
        rawWeightOrBps: s.rawWeightOrBps,
        isAdminOverride: s.isAdminOverride,
      })),
    );

    const payerName =
      tripMembers.find((m) => m.id === input.paidByMemberId)?.displayName ??
      actor.displayName;
    const splitByMember = Object.fromEntries(
      computedSplits.map((s) => [s.memberId, s.shareAmountMinor]),
    );

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "EXPENSE_ADDED",
      summary: `${payerName} paid ${formatCurrency(amountMinor, baseCurrency)} for "${input.title}"`,
      involvedMemberIds: [
        actor.id,
        input.paidByMemberId,
        ...computedSplits.map((s) => s.memberId),
      ],
      metadata: {
        kind: "EXPENSE",
        event: "CREATED",
        expenseId: created.id,
        title: input.title,
        category: input.category,
        amountMinor,
        paidByMemberId: input.paidByMemberId,
        paidByName: payerName,
        splitByMember,
      },
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateExpense(
  tripId: string,
  expenseId: string,
  input: UpdateExpenseInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(expenseId)) {
    throw new AppError(400, "INVALID_ID", "Invalid expense ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    const [existing] = await tx
      .select()
      .from(schema.expenses)
      .where(
        and(eq(schema.expenses.id, expenseId), eq(schema.expenses.tripId, tripId)),
      )
      .limit(1);

    if (!existing) {
      throw new AppError(404, "EXPENSE_NOT_FOUND", "Expense not found");
    }

    if (
      !permissions.canEditExpense({
        createdByMemberId: existing.createdByMemberId,
        paidByMemberId: existing.paidByMemberId,
      })
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You can only edit expenses you created or paid for unless you are an active Trip Admin.",
      );
    }

    if (existing.version !== input.expectedVersion) {
      throw new AppError(
        409,
        "EXPENSE_CONFLICT",
        "This expense was edited by someone else. Synced latest details.",
        { currentVersion: existing.version },
      );
    }

    const [tripMembers, tripStops] = await Promise.all([
      tx
        .select()
        .from(schema.tripMembers)
        .where(eq(schema.tripMembers.tripId, tripId)),
      tx
        .select({
          id: schema.routeStops.id,
          orderIndex: schema.routeStops.orderIndex,
        })
        .from(schema.routeStops)
        .where(eq(schema.routeStops.tripId, tripId)),
    ]);

    const baseCurrency = trip.baseCurrency as SupportedCurrency;
    const { amountMinor, computedSplits } = validateExpenseDomainInputs({
      tripMembers,
      tripStops,
      tripBaseCurrency: baseCurrency,
      tripTimezone: trip.timezone,
      canOverrideEligibility: permissions.canOverrideEligibility,
      input,
    });

    const updatedExpenses = await tx
      .update(schema.expenses)
      .set({
        title: input.title,
        category: input.category,
        amountMinor,
        originalAmountMinor: input.originalAmountMinor,
        originalCurrency: input.originalCurrency,
        fxRateMicros:
          input.originalCurrency === baseCurrency ? 1_000_000 : input.fxRateMicros,
        incurredAt: new Date(input.incurredAt),
        incurredPrecision: input.incurredPrecision,
        isAdvanceFixed: input.isAdvanceFixed,
        paidByMemberId: input.paidByMemberId,
        splitType: input.splitType,
        stopId: input.stopId ?? null,
        notes: input.notes ?? null,
        version: existing.version + 1,
      })
      .where(
        and(
          eq(schema.expenses.id, expenseId),
          eq(schema.expenses.tripId, tripId),
          eq(schema.expenses.version, input.expectedVersion),
        ),
      )
      .returning({ id: schema.expenses.id });

    if (updatedExpenses.length === 0) {
      throw new AppError(
        409,
        "EXPENSE_CONFLICT",
        "This expense was edited by someone else. Synced latest details.",
      );
    }

    const oldSplits = await tx
      .select({ memberId: schema.expenseSplits.memberId })
      .from(schema.expenseSplits)
      .where(eq(schema.expenseSplits.expenseId, expenseId));

    await tx
      .delete(schema.expenseSplits)
      .where(eq(schema.expenseSplits.expenseId, expenseId));
    await tx.insert(schema.expenseSplits).values(
      computedSplits.map((s) => ({
        expenseId,
        memberId: s.memberId,
        shareAmountMinor: s.shareAmountMinor,
        rawWeightOrBps: s.rawWeightOrBps,
        isAdminOverride: s.isAdminOverride,
      })),
    );

    const payerName =
      tripMembers.find((m) => m.id === input.paidByMemberId)?.displayName ??
      actor.displayName;
    const splitByMember = Object.fromEntries(
      computedSplits.map((s) => [s.memberId, s.shareAmountMinor]),
    );

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "EXPENSE_UPDATED",
      summary: `${actor.displayName} updated "${input.title}" (${formatCurrency(amountMinor, baseCurrency)})`,
      involvedMemberIds: [
        actor.id,
        existing.createdByMemberId,
        existing.paidByMemberId,
        input.paidByMemberId,
        ...oldSplits.map((s) => s.memberId),
        ...computedSplits.map((s) => s.memberId),
      ],
      metadata: {
        kind: "EXPENSE",
        event: "UPDATED",
        expenseId,
        title: input.title,
        category: input.category,
        amountMinor,
        paidByMemberId: input.paidByMemberId,
        paidByName: payerName,
        splitByMember,
      },
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function deleteExpense(
  tripId: string,
  expenseId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(expenseId)) {
    throw new AppError(400, "INVALID_ID", "Invalid expense ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    const [existing] = await tx
      .select()
      .from(schema.expenses)
      .where(
        and(eq(schema.expenses.id, expenseId), eq(schema.expenses.tripId, tripId)),
      )
      .limit(1);

    if (!existing) {
      throw new AppError(404, "EXPENSE_NOT_FOUND", "Expense not found");
    }

    if (
      !permissions.canDeleteExpense({
        createdByMemberId: existing.createdByMemberId,
        paidByMemberId: existing.paidByMemberId,
      })
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "You can only delete expenses you logged or paid for unless you are an active Trip Admin.",
      );
    }

    const [oldSplits, tripMembers] = await Promise.all([
      tx
        .select({
          memberId: schema.expenseSplits.memberId,
          shareAmountMinor: schema.expenseSplits.shareAmountMinor,
        })
        .from(schema.expenseSplits)
        .where(eq(schema.expenseSplits.expenseId, expenseId)),
      tx
        .select({
          id: schema.tripMembers.id,
          displayName: schema.tripMembers.displayName,
        })
        .from(schema.tripMembers)
        .where(eq(schema.tripMembers.tripId, tripId)),
    ]);

    const payerName =
      tripMembers.find((m) => m.id === existing.paidByMemberId)?.displayName ??
      actor.displayName;
    const splitByMember = Object.fromEntries(
      oldSplits.map((s) => [s.memberId, s.shareAmountMinor]),
    );

    await tx.delete(schema.expenses).where(eq(schema.expenses.id, expenseId));
    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "EXPENSE_DELETED",
      summary: `${actor.displayName} deleted expense "${existing.title}"`,
      involvedMemberIds: [
        actor.id,
        existing.createdByMemberId,
        existing.paidByMemberId,
        ...oldSplits.map((s) => s.memberId),
      ],
      metadata: {
        kind: "EXPENSE",
        event: "DELETED",
        expenseId,
        title: existing.title,
        category: existing.category as ExpenseCategory,
        amountMinor: existing.amountMinor,
        paidByMemberId: existing.paidByMemberId,
        paidByName: payerName,
        splitByMember,
      },
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}
