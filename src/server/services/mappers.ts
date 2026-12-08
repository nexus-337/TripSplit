import type {
  ActivityLogDTO,
  CategoryBudgetDTO,
  ExpenseDTO,
  ExpenseSplitDTO,
  RouteLegDTO,
  RouteLegVariantDTO,
  RouteStopDTO,
  SettlementPaymentDTO,
  TripMemberDTO,
  TripMessageDTO,
  TripSummaryDTO,
} from "@/contracts/types";
import { resolvePermissionsPolicy } from "@/domain/permissions";
import type { schema } from "@/server/db";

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
    role: row.role,
    isCreator: row.isCreator,
    status: row.status,
    joinedAt: row.joinedAt.toISOString(),
    leftAt: row.leftAt ? row.leftAt.toISOString() : null,
    entryStopId: row.entryStopId ?? null,
    exitStopId: row.exitStopId ?? null,
  };
}

export function mapExpenseSplitRow(
  split: typeof schema.expenseSplits.$inferSelect,
): ExpenseSplitDTO {
  return {
    id: split.id,
    expenseId: split.expenseId,
    memberId: split.memberId,
    shareAmountMinor: split.shareAmountMinor,
    rawWeightOrBps: split.rawWeightOrBps,
    isAdminOverride: split.isAdminOverride,
  };
}

export function mapExpenseRow(
  exp: typeof schema.expenses.$inferSelect,
  splits: ExpenseSplitDTO[],
): ExpenseDTO {
  return {
    id: exp.id,
    tripId: exp.tripId,
    title: exp.title,
    category: exp.category,
    amountMinor: exp.amountMinor,
    originalAmountMinor: exp.originalAmountMinor,
    originalCurrency: exp.originalCurrency,
    fxRateMicros: exp.fxRateMicros,
    incurredAt: exp.incurredAt.toISOString(),
    incurredPrecision: exp.incurredPrecision,
    isAdvanceFixed: exp.isAdvanceFixed,
    paidByMemberId: exp.paidByMemberId,
    splitType: exp.splitType,
    stopId: exp.stopId,
    notes: exp.notes,
    version: exp.version,
    createdByMemberId: exp.createdByMemberId,
    createdAt: exp.createdAt.toISOString(),
    splits,
  };
}

export function mapStopRow(
  stop: typeof schema.routeStops.$inferSelect,
  stopSpendMinor: number,
): RouteStopDTO {
  return {
    id: stop.id,
    tripId: stop.tripId,
    name: stop.name,
    stopRole: stop.stopRole,
    legPhase: stop.legPhase,
    orderIndex: stop.orderIndex,
    arrivalAt: stop.arrivalAt ? stop.arrivalAt.toISOString() : null,
    departureAt: stop.departureAt ? stop.departureAt.toISOString() : null,
    durationMinutes: stop.durationMinutes,
    notes: stop.notes,
    lat: stop.lat,
    lng: stop.lng,
    version: stop.version,
    stopSpendMinor,
  };
}

export function mapLegRow(
  leg: typeof schema.routeLegs.$inferSelect,
  variants: RouteLegVariantDTO[],
): RouteLegDTO {
  return {
    id: leg.id,
    tripId: leg.tripId,
    fromStopId: leg.fromStopId,
    toStopId: leg.toStopId,
    legPhase: leg.legPhase,
    travelMode: leg.travelMode,
    estimatedMinutes: leg.estimatedMinutes,
    notes: leg.notes,
    variants,
  };
}

export function mapSettlementRow(
  payment: typeof schema.settlementPayments.$inferSelect,
): SettlementPaymentDTO {
  return {
    id: payment.id,
    tripId: payment.tripId,
    fromMemberId: payment.fromMemberId,
    toMemberId: payment.toMemberId,
    amountMinor: payment.amountMinor,
    paidAt: payment.paidAt.toISOString(),
    recordedByMemberId: payment.recordedByMemberId,
    note: payment.note,
    voidedAt: payment.voidedAt ? payment.voidedAt.toISOString() : null,
  };
}

export function mapCategoryBudgetRow(
  budget: typeof schema.categoryBudgets.$inferSelect,
): CategoryBudgetDTO {
  return {
    id: budget.id,
    tripId: budget.tripId,
    category: budget.category,
    limitMinor: budget.limitMinor,
  };
}

export function mapActivityLogRow(
  row: typeof schema.activityLogs.$inferSelect,
): ActivityLogDTO {
  return {
    id: row.id,
    tripId: row.tripId,
    actorMemberId: row.actorMemberId,
    actorName: row.actorName,
    action: row.action,
    summary: row.summary,
    involvedMemberIds: row.involvedMemberIds ?? null,
    metadata: row.metadata ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapTripSummaryRow(
  trip: typeof schema.trips.$inferSelect,
  hasExpenses: boolean,
): TripSummaryDTO {
  return {
    id: trip.id,
    name: trip.name,
    origin: trip.origin,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    baseCurrency: trip.baseCurrency,
    timezone: trip.timezone,
    tripType: trip.tripType,
    permissionPreset: trip.permissionPreset,
    permissionsPolicy: resolvePermissionsPolicy(
      trip.permissionPreset,
      trip.permissionsPolicy,
    ),
    budgetMinor: trip.budgetMinor,
    inviteCode: trip.inviteCode,
    status: trip.status,
    closedAt: trip.closedAt ? trip.closedAt.toISOString() : null,
    routeVersion: trip.routeVersion,
    eventVersion: trip.eventVersion,
    isDemo: trip.isDemo,
    hasExpenses,
    createdAt: trip.createdAt.toISOString(),
  };
}

export function mapMessageRows(
  messageRows: Array<typeof schema.tripMessages.$inferSelect>,
  memberById: Map<string, TripMemberDTO>,
): TripMessageDTO[] {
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
