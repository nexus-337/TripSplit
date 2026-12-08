import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { isValidUuid } from "@/contracts/schemas";
import type {
  ExpenseDTO,
  RouteLegVariantDTO,
  TripMemberDTO,
  TripMessageDTO,
  TripWorkspaceDTO,
} from "@/contracts/types";
import { computeMemberBalances, simplifyDebts } from "@/domain/finance";
import { getDb, schema } from "@/server/db";
import { type AuthContext, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";
import {
  mapActivityLogRow,
  mapCategoryBudgetRow,
  mapExpenseRow,
  mapExpenseSplitRow,
  mapLegRow,
  mapMemberRow,
  mapMessageRows,
  mapSettlementRow,
  mapStopRow,
  mapTripSummaryRow,
} from "./mappers";

interface CoreFinancialSnapshot {
  trip: typeof schema.trips.$inferSelect;
  currentMemberRow: typeof schema.tripMembers.$inferSelect;
  memberRows: Array<typeof schema.tripMembers.$inferSelect>;
  stopRows: Array<typeof schema.routeStops.$inferSelect>;
  expenseRows: Array<typeof schema.expenses.$inferSelect>;
  splitRows: Array<{ split: typeof schema.expenseSplits.$inferSelect }>;
  settlementRows: Array<typeof schema.settlementPayments.$inferSelect>;
  budgetRows: Array<typeof schema.categoryBudgets.$inferSelect>;
  legRows?: Array<typeof schema.routeLegs.$inferSelect>;
  variantRows?: Array<typeof schema.routeLegVariants.$inferSelect>;
  variantMemberRows?: Array<{ vm: typeof schema.routeLegVariantMembers.$inferSelect }>;
  recentActivityRows?: Array<typeof schema.activityLogs.$inferSelect>;
  financialActivityRows?: Array<typeof schema.activityLogs.$inferSelect>;
  messageRows?: Array<typeof schema.tripMessages.$inferSelect>;
}

async function queryRepeatableCoreSnapshot(
  tripId: string,
  auth: AuthContext,
  options: { includeLegsAndVariants: boolean; includeActivityAndMessages?: boolean },
): Promise<CoreFinancialSnapshot> {
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }
  const db = getDb();

  return db.transaction(
    async (tx) => {
      const { trip, member: currentMemberRow } = await requireTripAndMember(
        tx,
        tripId,
        auth,
      );

      const [
        memberRows,
        stopRows,
        expenseRows,
        splitRows,
        settlementRows,
        budgetRows,
        routeDetails,
        feedDetails,
      ] = await Promise.all([
        tx
          .select()
          .from(schema.tripMembers)
          .where(eq(schema.tripMembers.tripId, tripId))
          .orderBy(desc(schema.tripMembers.isCreator), asc(schema.tripMembers.joinedAt)),
        tx
          .select()
          .from(schema.routeStops)
          .where(eq(schema.routeStops.tripId, tripId))
          .orderBy(asc(schema.routeStops.orderIndex)),
        tx
          .select()
          .from(schema.expenses)
          .where(eq(schema.expenses.tripId, tripId))
          .orderBy(desc(schema.expenses.incurredAt), desc(schema.expenses.createdAt)),
        tx
          .select({ split: schema.expenseSplits })
          .from(schema.expenseSplits)
          .innerJoin(
            schema.expenses,
            eq(schema.expenseSplits.expenseId, schema.expenses.id),
          )
          .where(eq(schema.expenses.tripId, tripId)),
        tx
          .select()
          .from(schema.settlementPayments)
          .where(eq(schema.settlementPayments.tripId, tripId))
          .orderBy(desc(schema.settlementPayments.paidAt)),
        tx
          .select()
          .from(schema.categoryBudgets)
          .where(eq(schema.categoryBudgets.tripId, tripId)),
        options.includeLegsAndVariants
          ? Promise.all([
              tx.select().from(schema.routeLegs).where(eq(schema.routeLegs.tripId, tripId)),
              tx
                .select()
                .from(schema.routeLegVariants)
                .where(eq(schema.routeLegVariants.tripId, tripId)),
              tx
                .select({ vm: schema.routeLegVariantMembers })
                .from(schema.routeLegVariantMembers)
                .innerJoin(
                  schema.routeLegVariants,
                  eq(
                    schema.routeLegVariantMembers.variantId,
                    schema.routeLegVariants.id,
                  ),
                )
                .where(eq(schema.routeLegVariants.tripId, tripId)),
            ])
          : Promise.resolve(null),
        options.includeActivityAndMessages
          ? Promise.all([
              tx
                .select()
                .from(schema.activityLogs)
                .where(eq(schema.activityLogs.tripId, tripId))
                .orderBy(desc(schema.activityLogs.createdAt))
                .limit(100),
              tx
                .select()
                .from(schema.activityLogs)
                .where(
                  and(
                    eq(schema.activityLogs.tripId, tripId),
                    isNotNull(schema.activityLogs.metadata),
                  ),
                )
                .orderBy(desc(schema.activityLogs.createdAt))
                .limit(2000),
              tx
                .select()
                .from(schema.tripMessages)
                .where(eq(schema.tripMessages.tripId, tripId))
                .orderBy(desc(schema.tripMessages.createdAt))
                .limit(300),
            ])
          : Promise.resolve(null),
      ]);

      return {
        trip,
        currentMemberRow,
        memberRows,
        stopRows,
        expenseRows,
        splitRows,
        settlementRows,
        budgetRows,
        ...(routeDetails
          ? {
              legRows: routeDetails[0],
              variantRows: routeDetails[1],
              variantMemberRows: routeDetails[2],
            }
          : {}),
        ...(feedDetails
          ? {
              recentActivityRows: feedDetails[0],
              financialActivityRows: feedDetails[1],
              messageRows: feedDetails[2],
            }
          : {}),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

function mapCoreFinancialEntities(snapshot: CoreFinancialSnapshot) {
  const members: TripMemberDTO[] = snapshot.memberRows.map(mapMemberRow);

  const splitsByExpense = new Map<string, ExpenseDTO["splits"]>();
  for (const { split } of snapshot.splitRows) {
    const arr = splitsByExpense.get(split.expenseId) ?? [];
    arr.push(mapExpenseSplitRow(split));
    splitsByExpense.set(split.expenseId, arr);
  }

  const stopSpendMap = new Map<string, number>();
  const expenses = snapshot.expenseRows.map((exp) => {
    if (exp.stopId) {
      stopSpendMap.set(exp.stopId, (stopSpendMap.get(exp.stopId) ?? 0) + exp.amountMinor);
    }
    return mapExpenseRow(exp, splitsByExpense.get(exp.id) ?? []);
  });

  const stops = snapshot.stopRows.map((s) =>
    mapStopRow(s, stopSpendMap.get(s.id) ?? 0),
  );
  const settlementPayments = snapshot.settlementRows.map(mapSettlementRow);
  const categoryBudgets = snapshot.budgetRows.map(mapCategoryBudgetRow);
  const tripSummary = mapTripSummaryRow(snapshot.trip, expenses.length > 0);

  return {
    trip: tripSummary,
    members,
    stops,
    expenses,
    settlementPayments,
    categoryBudgets,
  };
}

export async function loadTripWorkspaceDTO(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const snapshot = await queryRepeatableCoreSnapshot(tripId, auth, {
    includeLegsAndVariants: true,
    includeActivityAndMessages: true,
  });

  const recentActivityRows = snapshot.recentActivityRows ?? [];
  const financialActivityRows = snapshot.financialActivityRows ?? [];
  const messageRows = snapshot.messageRows ?? [];

  const core = mapCoreFinancialEntities(snapshot);

  const membersByVariant = new Map<string, string[]>();
  for (const { vm } of snapshot.variantMemberRows ?? []) {
    const arr = membersByVariant.get(vm.variantId) ?? [];
    arr.push(vm.memberId);
    membersByVariant.set(vm.variantId, arr);
  }

  const variantsByLeg = new Map<string, RouteLegVariantDTO[]>();
  for (const v of snapshot.variantRows ?? []) {
    const arr = variantsByLeg.get(v.legId) ?? [];
    arr.push({
      id: v.id,
      tripId: v.tripId,
      legId: v.legId,
      label: v.label,
      travelMode: v.travelMode,
      memberIds: membersByVariant.get(v.id) ?? [],
    });
    variantsByLeg.set(v.legId, arr);
  }

  const legs = (snapshot.legRows ?? []).map((l) =>
    mapLegRow(l, variantsByLeg.get(l.id) ?? []),
  );

  // Merge recent feed logs + full financial history logs without duplicates
  const activityById = new Map<string, typeof schema.activityLogs.$inferSelect>();
  for (const row of recentActivityRows) {
    activityById.set(row.id, row);
  }
  for (const row of financialActivityRows) {
    activityById.set(row.id, row);
  }
  const activityLogs = [...activityById.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map(mapActivityLogRow);

  const balances = computeMemberBalances({
    members: core.members,
    expenses: core.expenses,
    settlementPayments: core.settlementPayments,
  });

  const suggestedSettlements = simplifyDebts(
    balances.map((b) => ({
      memberId: b.memberId,
      netBalanceMinor: b.netBalanceMinor,
    })),
  );

  const memberById = new Map(core.members.map((m) => [m.id, m]));
  const messages = mapMessageRows(messageRows, memberById);

  return {
    trip: core.trip,
    currentMember: mapMemberRow(snapshot.currentMemberRow),
    members: core.members,
    stops: core.stops,
    legs,
    expenses: core.expenses,
    settlementPayments: core.settlementPayments,
    categoryBudgets: core.categoryBudgets,
    balances,
    suggestedSettlements,
    activityLogs,
    messages,
  };
}

export async function loadTripFinancialSnapshot(
  tripId: string,
  auth: AuthContext,
) {
  const snapshot = await queryRepeatableCoreSnapshot(tripId, auth, {
    includeLegsAndVariants: false,
  });
  return mapCoreFinancialEntities(snapshot);
}

export async function loadTripMessagesSnapshot(
  tripId: string,
  auth: AuthContext,
): Promise<TripMessageDTO[]> {
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }
  const db = getDb();
  await requireTripAndMember(db, tripId, auth);

  const [memberRows, messageRows] = await Promise.all([
    db.select().from(schema.tripMembers).where(eq(schema.tripMembers.tripId, tripId)),
    db
      .select()
      .from(schema.tripMessages)
      .where(eq(schema.tripMessages.tripId, tripId))
      .orderBy(desc(schema.tripMessages.createdAt))
      .limit(300),
  ]);

  const memberById = new Map(memberRows.map((m) => [m.id, mapMemberRow(m)]));
  return mapMessageRows(messageRows, memberById);
}
