import crypto from "node:crypto";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { isValidUuid } from "@/contracts/schemas";
import type {
  ActivityLogDTO,
  ActivityLogMetadata,
  CategoryBudgetDTO,
  ExpenseCategory,
  ExpenseDTO,
  IncurredPrecision,
  LegPhase,
  MemberRole,
  MemberStatus,
  PermissionPreset,
  RouteLegDTO,
  RouteLegVariantDTO,
  RouteStopDTO,
  SettlementPaymentDTO,
  SplitType,
  StopRole,
  SupportedCurrency,
  TravelMode,
  TripMemberDTO,
  TripMessageDTO,
  TripPermissionsPolicy,
  TripStatus,
  TripSummaryDTO,
  TripType,
  TripWorkspaceDTO,
} from "@/contracts/types";
import { computeMemberBalances, simplifyDebts } from "@/domain/finance";
import {
  evaluateTripPermissions,
  resolvePermissionsPolicy,
  type EvaluatedTripPermissions,
} from "@/domain/permissions";
import { getDb, schema, type TripSplitDb } from "@/server/db";
import { AppError } from "./errors";

export type DbOrTx =
  | TripSplitDb
  | Parameters<Parameters<TripSplitDb["transaction"]>[0]>[0];

export interface AuthContext {
  sessionUserId: string | null;
  demoActorMemberId?: string | null;
}

const AVATAR_COLORS = [
  "#10B981",
  "#06B6D4",
  "#6366F1",
  "#F59E0B",
  "#EC4899",
  "#8B5CF6",
  "#14B8A6",
  "#F97316",
];

export function pickAvatarColor(index: number): string {
  return AVATAR_COLORS[Math.abs(index) % AVATAR_COLORS.length];
}

export function generateInviteCode(prefix = "TRP"): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const bytes = crypto.randomBytes(5);
  for (let i = 0; i < 5; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `${prefix}${code}`;
}

export async function bumpTripVersions(
  tx: DbOrTx,
  tripId: string,
  options?: { bumpRoute?: boolean },
): Promise<{ eventVersion: number; routeVersion: number }> {
  const updates = options?.bumpRoute
    ? {
        eventVersion: sql`${schema.trips.eventVersion} + 1`,
        routeVersion: sql`${schema.trips.routeVersion} + 1`,
      }
    : {
        eventVersion: sql`${schema.trips.eventVersion} + 1`,
      };

  const [updated] = await tx
    .update(schema.trips)
    .set(updates)
    .where(eq(schema.trips.id, tripId))
    .returning({
      eventVersion: schema.trips.eventVersion,
      routeVersion: schema.trips.routeVersion,
    });

  if (!updated) {
    throw new AppError(404, "TRIP_NOT_FOUND", "Trip not found");
  }
  return updated;
}

export async function recordActivity(
  tx: DbOrTx,
  params: {
    tripId: string;
    actorMemberId: string | null;
    actorName: string;
    action: string;
    summary: string;
    involvedMemberIds?: string[] | null;
    metadata?: ActivityLogMetadata | null;
  },
): Promise<void> {
  await tx.insert(schema.activityLogs).values({
    tripId: params.tripId,
    actorMemberId: params.actorMemberId,
    actorName: params.actorName,
    action: params.action,
    summary: params.summary,
    involvedMemberIds: params.involvedMemberIds
      ? [...new Set(params.involvedMemberIds)]
      : null,
    metadata: params.metadata ?? null,
  });
}

export function mapMemberRow(
  row: typeof schema.tripMembers.$inferSelect,
): TripMemberDTO {
  return {
    id: row.id,
    tripId: row.tripId,
    displayName: row.displayName,
    email: row.email,
    upiId: row.upiId,
    avatarColor: row.avatarColor,
    role: row.role as MemberRole,
    isCreator: row.isCreator,
    status: row.status as MemberStatus,
    joinedAt: row.joinedAt.toISOString(),
    leftAt: row.leftAt ? row.leftAt.toISOString() : null,
    entryStopId: row.entryStopId ?? null,
    exitStopId: row.exitStopId ?? null,
  };
}

export async function requireTripAndMember(
  db: DbOrTx,
  tripId: string,
  auth: AuthContext,
  options?: { requireActiveTrip?: boolean; forUpdate?: boolean },
): Promise<{
  trip: typeof schema.trips.$inferSelect;
  member: typeof schema.tripMembers.$inferSelect;
  permissions: EvaluatedTripPermissions;
}> {
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }

  const tripQuery = db
    .select()
    .from(schema.trips)
    .where(eq(schema.trips.id, tripId))
    .limit(1);
  const [trip] = options?.forUpdate
    ? await tripQuery.for("update")
    : await tripQuery;

  if (!trip) {
    throw new AppError(404, "TRIP_NOT_FOUND", "Trip not found");
  }

  if (options?.requireActiveTrip && trip.status !== "ACTIVE") {
    throw new AppError(
      400,
      "TRIP_CLOSED",
      "This trip is closed. Reopen it as Admin to make edits.",
    );
  }

  let member: typeof schema.tripMembers.$inferSelect | undefined;

  if (trip.isDemo) {
    if (auth.demoActorMemberId && isValidUuid(auth.demoActorMemberId)) {
      const [foundDemo] = await db
        .select()
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.id, auth.demoActorMemberId),
            eq(schema.tripMembers.tripId, tripId),
          ),
        )
        .limit(1);
      member = foundDemo;
    }
    if (!member && auth.sessionUserId) {
      const [foundBySession] = await db
        .select()
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.tripId, tripId),
            eq(schema.tripMembers.userId, auth.sessionUserId),
          ),
        )
        .limit(1);
      member = foundBySession;
    }
    if (!member) {
      const [defaultAdmin] = await db
        .select()
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.tripId, tripId),
            eq(schema.tripMembers.role, "ADMIN"),
          ),
        )
        .orderBy(desc(schema.tripMembers.isCreator), asc(schema.tripMembers.joinedAt))
        .limit(1);
      member = defaultAdmin;
    }
  } else {
    if (!auth.sessionUserId) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "Join this trip with your name or invite link to collaborate.",
      );
    }
    const [found] = await db
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.tripId, tripId),
          eq(schema.tripMembers.userId, auth.sessionUserId),
        ),
      )
      .limit(1);
    member = found;
  }

  if (!member) {
    throw new AppError(
      403,
      "NOT_A_MEMBER",
      "You are not a member of this trip yet. Join using the invite code.",
    );
  }

  const permissions = evaluateTripPermissions({
    tripStatus: trip.status as TripStatus,
    preset: trip.permissionPreset as PermissionPreset,
    policy: trip.permissionsPolicy as TripPermissionsPolicy,
    member: {
      id: member.id,
      role: member.role as MemberRole,
      isCreator: member.isCreator,
      status: member.status as MemberStatus,
    },
  });

  return { trip, member, permissions };
}

export async function loadTripWorkspaceDTO(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }
  const db = getDb();

  const [financialSnapshot, recentActivityRows, financialActivityRows, messageRows] =
    await Promise.all([
      db.transaction(
        async (tx) => {
          const { trip, member: currentMemberRow } = await requireTripAndMember(
            tx,
            tripId,
            auth,
          );

          const [
            memberRows,
            stopRows,
            legRows,
            variantRows,
            variantMemberRows,
            expenseRows,
            splitRows,
            settlementRows,
            budgetRows,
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
                eq(schema.routeLegVariantMembers.variantId, schema.routeLegVariants.id),
              )
              .where(eq(schema.routeLegVariants.tripId, tripId)),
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
          ]);

          return {
            trip,
            currentMemberRow,
            memberRows,
            stopRows,
            legRows,
            variantRows,
            variantMemberRows,
            expenseRows,
            splitRows,
            settlementRows,
            budgetRows,
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
      db
        .select()
        .from(schema.activityLogs)
        .where(eq(schema.activityLogs.tripId, tripId))
        .orderBy(desc(schema.activityLogs.createdAt))
        .limit(100),
      db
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
      db
        .select()
        .from(schema.tripMessages)
        .where(eq(schema.tripMessages.tripId, tripId))
        .orderBy(desc(schema.tripMessages.createdAt))
        .limit(300),
    ]);

  const {
    trip,
    currentMemberRow,
    memberRows,
    stopRows,
    legRows,
    variantRows,
    variantMemberRows,
    expenseRows,
    splitRows,
    settlementRows,
    budgetRows,
  } = financialSnapshot;

  // Merge recent feed logs + full financial history logs without duplicates
  const activityById = new Map<string, typeof schema.activityLogs.$inferSelect>();
  for (const row of recentActivityRows) {
    activityById.set(row.id, row);
  }
  for (const row of financialActivityRows) {
    activityById.set(row.id, row);
  }
  const activityRows = [...activityById.values()].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );

  const members: TripMemberDTO[] = memberRows.map(mapMemberRow);

  const membersByVariant = new Map<string, string[]>();
  for (const { vm } of variantMemberRows) {
    const arr = membersByVariant.get(vm.variantId) ?? [];
    arr.push(vm.memberId);
    membersByVariant.set(vm.variantId, arr);
  }

  const variantsByLeg = new Map<string, RouteLegVariantDTO[]>();
  for (const v of variantRows) {
    const arr = variantsByLeg.get(v.legId) ?? [];
    arr.push({
      id: v.id,
      tripId: v.tripId,
      legId: v.legId,
      label: v.label,
      travelMode: v.travelMode as TravelMode,
      memberIds: membersByVariant.get(v.id) ?? [],
    });
    variantsByLeg.set(v.legId, arr);
  }

  const splitsByExpense = new Map<string, ExpenseDTO["splits"]>();
  for (const { split } of splitRows) {
    const arr = splitsByExpense.get(split.expenseId) ?? [];
    arr.push({
      id: split.id,
      expenseId: split.expenseId,
      memberId: split.memberId,
      shareAmountMinor: split.shareAmountMinor,
      rawWeightOrBps: split.rawWeightOrBps,
      isAdminOverride: split.isAdminOverride,
    });
    splitsByExpense.set(split.expenseId, arr);
  }

  const stopSpendMap = new Map<string, number>();
  const expenses: ExpenseDTO[] = expenseRows.map((exp) => {
    if (exp.stopId) {
      stopSpendMap.set(exp.stopId, (stopSpendMap.get(exp.stopId) ?? 0) + exp.amountMinor);
    }
    return {
      id: exp.id,
      tripId: exp.tripId,
      title: exp.title,
      category: exp.category as ExpenseCategory,
      amountMinor: exp.amountMinor,
      originalAmountMinor: exp.originalAmountMinor,
      originalCurrency: exp.originalCurrency as SupportedCurrency,
      fxRateMicros: exp.fxRateMicros,
      incurredAt: exp.incurredAt.toISOString(),
      incurredPrecision: exp.incurredPrecision as IncurredPrecision,
      isAdvanceFixed: exp.isAdvanceFixed,
      paidByMemberId: exp.paidByMemberId,
      splitType: exp.splitType as SplitType,
      stopId: exp.stopId,
      notes: exp.notes,
      version: exp.version,
      createdByMemberId: exp.createdByMemberId,
      createdAt: exp.createdAt.toISOString(),
      splits: splitsByExpense.get(exp.id) ?? [],
    };
  });

  const stops: RouteStopDTO[] = stopRows.map((s) => ({
    id: s.id,
    tripId: s.tripId,
    name: s.name,
    stopRole: s.stopRole as StopRole,
    legPhase: s.legPhase as LegPhase,
    orderIndex: s.orderIndex,
    arrivalAt: s.arrivalAt ? s.arrivalAt.toISOString() : null,
    departureAt: s.departureAt ? s.departureAt.toISOString() : null,
    durationMinutes: s.durationMinutes,
    notes: s.notes,
    lat: s.lat,
    lng: s.lng,
    version: s.version,
    stopSpendMinor: stopSpendMap.get(s.id) ?? 0,
  }));

  const legs: RouteLegDTO[] = legRows.map((l) => ({
    id: l.id,
    tripId: l.tripId,
    fromStopId: l.fromStopId,
    toStopId: l.toStopId,
    legPhase: l.legPhase as LegPhase,
    travelMode: l.travelMode as TravelMode,
    estimatedMinutes: l.estimatedMinutes,
    notes: l.notes,
    variants: variantsByLeg.get(l.id) ?? [],
  }));

  const settlementPayments: SettlementPaymentDTO[] = settlementRows.map((p) => ({
    id: p.id,
    tripId: p.tripId,
    fromMemberId: p.fromMemberId,
    toMemberId: p.toMemberId,
    amountMinor: p.amountMinor,
    paidAt: p.paidAt.toISOString(),
    recordedByMemberId: p.recordedByMemberId,
    note: p.note,
    voidedAt: p.voidedAt ? p.voidedAt.toISOString() : null,
  }));

  const categoryBudgets: CategoryBudgetDTO[] = budgetRows.map((b) => ({
    id: b.id,
    tripId: b.tripId,
    category: b.category as ExpenseCategory,
    limitMinor: b.limitMinor,
  }));

  const activityLogs: ActivityLogDTO[] = activityRows.map((a) => ({
    id: a.id,
    tripId: a.tripId,
    actorMemberId: a.actorMemberId,
    actorName: a.actorName,
    action: a.action,
    summary: a.summary,
    involvedMemberIds: a.involvedMemberIds ?? null,
    metadata: a.metadata ?? null,
    createdAt: a.createdAt.toISOString(),
  }));

  const rawBalances = computeMemberBalances({
    members,
    expenses,
    settlementPayments,
  });
  const memberById = new Map(members.map((m) => [m.id, m]));
  const balances = rawBalances.map((b) => ({
    ...b,
    isCreator: memberById.get(b.memberId)?.isCreator ?? false,
  }));

  const suggestedSettlements = simplifyDebts(
    balances.map((b) => ({
      memberId: b.memberId,
      netBalanceMinor: b.netBalanceMinor,
    })),
  );

  const messages: TripMessageDTO[] = [...messageRows].reverse().map((msg) => {
    const sender = memberById.get(msg.senderMemberId);
    return {
      id: msg.id,
      tripId: msg.tripId,
      senderMemberId: msg.senderMemberId,
      senderName: sender?.displayName ?? "Member",
      senderAvatarColor: sender?.avatarColor ?? "#06B6D4",
      senderRole: sender?.role ?? "MEMBER",
      senderIsCreator: sender?.isCreator ?? false,
      senderStatus: sender?.status ?? "ACTIVE",
      body: msg.body,
      createdAt: msg.createdAt.toISOString(),
    };
  });

  const preset = trip.permissionPreset as PermissionPreset;
  const resolvedPolicy = resolvePermissionsPolicy(
    preset,
    trip.permissionsPolicy as TripPermissionsPolicy,
  );

  const tripSummary: TripSummaryDTO = {
    id: trip.id,
    name: trip.name,
    origin: trip.origin,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    baseCurrency: trip.baseCurrency as SupportedCurrency,
    timezone: trip.timezone,
    tripType: trip.tripType as TripType,
    permissionPreset: preset,
    permissionsPolicy: resolvedPolicy,
    budgetMinor: trip.budgetMinor,
    inviteCode: trip.inviteCode,
    status: trip.status as TripStatus,
    closedAt: trip.closedAt ? trip.closedAt.toISOString() : null,
    routeVersion: trip.routeVersion,
    eventVersion: trip.eventVersion,
    isDemo: trip.isDemo,
    hasExpenses: expenses.length > 0,
    createdAt: trip.createdAt.toISOString(),
  };

  return {
    trip: tripSummary,
    currentMember: mapMemberRow(currentMemberRow),
    members,
    stops,
    legs,
    expenses,
    settlementPayments,
    categoryBudgets,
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
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }
  const db = getDb();

  const { trip, memberRows, stopRows, expenseRows, splitRows, settlementRows, budgetRows } =
    await db.transaction(
      async (tx) => {
        const { trip } = await requireTripAndMember(tx, tripId, auth);
        const [
          memberRows,
          stopRows,
          expenseRows,
          splitRows,
          settlementRows,
          budgetRows,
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
        ]);

        return {
          trip,
          memberRows,
          stopRows,
          expenseRows,
          splitRows,
          settlementRows,
          budgetRows,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );

  const members: TripMemberDTO[] = memberRows.map(mapMemberRow);
  const splitsByExpense = new Map<string, ExpenseDTO["splits"]>();
  for (const { split } of splitRows) {
    const arr = splitsByExpense.get(split.expenseId) ?? [];
    arr.push({
      id: split.id,
      expenseId: split.expenseId,
      memberId: split.memberId,
      shareAmountMinor: split.shareAmountMinor,
      rawWeightOrBps: split.rawWeightOrBps,
      isAdminOverride: split.isAdminOverride,
    });
    splitsByExpense.set(split.expenseId, arr);
  }

  const stopSpendMap = new Map<string, number>();
  const expenses: ExpenseDTO[] = expenseRows.map((exp) => {
    if (exp.stopId) {
      stopSpendMap.set(exp.stopId, (stopSpendMap.get(exp.stopId) ?? 0) + exp.amountMinor);
    }
    return {
      id: exp.id,
      tripId: exp.tripId,
      title: exp.title,
      category: exp.category as ExpenseCategory,
      amountMinor: exp.amountMinor,
      originalAmountMinor: exp.originalAmountMinor,
      originalCurrency: exp.originalCurrency as SupportedCurrency,
      fxRateMicros: exp.fxRateMicros,
      incurredAt: exp.incurredAt.toISOString(),
      incurredPrecision: exp.incurredPrecision as IncurredPrecision,
      isAdvanceFixed: exp.isAdvanceFixed,
      paidByMemberId: exp.paidByMemberId,
      splitType: exp.splitType as SplitType,
      stopId: exp.stopId,
      notes: exp.notes,
      version: exp.version,
      createdByMemberId: exp.createdByMemberId,
      createdAt: exp.createdAt.toISOString(),
      splits: splitsByExpense.get(exp.id) ?? [],
    };
  });

  const stops: RouteStopDTO[] = stopRows.map((s) => ({
    id: s.id,
    tripId: s.tripId,
    name: s.name,
    stopRole: s.stopRole as StopRole,
    legPhase: s.legPhase as LegPhase,
    orderIndex: s.orderIndex,
    arrivalAt: s.arrivalAt ? s.arrivalAt.toISOString() : null,
    departureAt: s.departureAt ? s.departureAt.toISOString() : null,
    durationMinutes: s.durationMinutes,
    notes: s.notes,
    lat: s.lat,
    lng: s.lng,
    version: s.version,
    stopSpendMinor: stopSpendMap.get(s.id) ?? 0,
  }));

  const settlementPayments: SettlementPaymentDTO[] = settlementRows.map((p) => ({
    id: p.id,
    tripId: p.tripId,
    fromMemberId: p.fromMemberId,
    toMemberId: p.toMemberId,
    amountMinor: p.amountMinor,
    paidAt: p.paidAt.toISOString(),
    recordedByMemberId: p.recordedByMemberId,
    note: p.note,
    voidedAt: p.voidedAt ? p.voidedAt.toISOString() : null,
  }));

  const categoryBudgets: CategoryBudgetDTO[] = budgetRows.map((b) => ({
    id: b.id,
    tripId: b.tripId,
    category: b.category as ExpenseCategory,
    limitMinor: b.limitMinor,
  }));

  const preset = trip.permissionPreset as PermissionPreset;
  const tripSummary: TripSummaryDTO = {
    id: trip.id,
    name: trip.name,
    origin: trip.origin,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    baseCurrency: trip.baseCurrency as SupportedCurrency,
    timezone: trip.timezone,
    tripType: trip.tripType as TripType,
    permissionPreset: preset,
    permissionsPolicy: resolvePermissionsPolicy(
      preset,
      trip.permissionsPolicy as TripPermissionsPolicy,
    ),
    budgetMinor: trip.budgetMinor,
    inviteCode: trip.inviteCode,
    status: trip.status as TripStatus,
    closedAt: trip.closedAt ? trip.closedAt.toISOString() : null,
    routeVersion: trip.routeVersion,
    eventVersion: trip.eventVersion,
    isDemo: trip.isDemo,
    hasExpenses: expenses.length > 0,
    createdAt: trip.createdAt.toISOString(),
  };

  return {
    trip: tripSummary,
    members,
    stops,
    expenses,
    settlementPayments,
    categoryBudgets,
  };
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
  return [...messageRows].reverse().map((msg) => {
    const sender = memberById.get(msg.senderMemberId);
    return {
      id: msg.id,
      tripId: msg.tripId,
      senderMemberId: msg.senderMemberId,
      senderName: sender?.displayName ?? "Member",
      senderAvatarColor: sender?.avatarColor ?? "#06B6D4",
      senderRole: sender?.role ?? "MEMBER",
      senderIsCreator: sender?.isCreator ?? false,
      senderStatus: sender?.status ?? "ACTIVE",
      body: msg.body,
      createdAt: msg.createdAt.toISOString(),
    };
  });
}
