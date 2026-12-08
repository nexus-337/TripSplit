export const TRIP_STATUSES = ["ACTIVE", "CLOSED"] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const TRIP_TYPES = ["ONE_WAY", "ROUND_TRIP"] as const;
export type TripType = (typeof TRIP_TYPES)[number];

export const LEG_PHASES = ["OUTBOUND", "RETURN"] as const;
export type LegPhase = (typeof LEG_PHASES)[number];

export const MEMBER_ROLES = ["ADMIN", "MEMBER"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const MEMBER_STATUSES = ["ACTIVE", "LEFT"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const STOP_ROLES = [
  "ORIGIN",
  "INTERMEDIATE",
  "DESTINATION",
  "RETURN_STOP",
  "RETURN_HOME",
] as const;
export type StopRole = (typeof STOP_ROLES)[number];

export const TRAVEL_MODES = [
  "CAR",
  "BUS",
  "TRAIN",
  "FLIGHT",
  "BIKE",
  "WALK",
] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const EXPENSE_CATEGORIES = [
  "STAY",
  "FOOD",
  "TRANSPORT",
  "ACTIVITIES",
  "SHOPPING",
  "OTHER",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SPLIT_TYPES = ["EQUAL", "EXACT", "PERCENTAGE", "SHARES"] as const;
export type SplitType = (typeof SPLIT_TYPES)[number];

export const INCURRED_PRECISIONS = ["DATE", "TIMESTAMP"] as const;
export type IncurredPrecision = (typeof INCURRED_PRECISIONS)[number];

export const PERMISSION_PRESETS = [
  "BALANCED",
  "STRICT_ADMIN",
  "OPEN_COLLAB",
  "CUSTOM",
] as const;
export type PermissionPreset = (typeof PERMISSION_PRESETS)[number];

export const BASIC_PERMISSION_SCOPES = ["ADMIN_ONLY", "ALL_MEMBERS"] as const;
export type BasicPermissionScope = (typeof BASIC_PERMISSION_SCOPES)[number];

export const EXPENSE_MUTATION_SCOPES = [
  "ADMIN_ONLY",
  "OWNER_AND_ADMIN",
  "ALL_MEMBERS",
] as const;
export type ExpenseMutationScope = (typeof EXPENSE_MUTATION_SCOPES)[number];

export const SETTLEMENT_PERMISSION_SCOPES = [
  "ADMIN_ONLY",
  "INVOLVED_AND_ADMIN",
  "ALL_MEMBERS",
] as const;
export type SettlementPermissionScope =
  (typeof SETTLEMENT_PERMISSION_SCOPES)[number];

export interface TripPermissionsPolicy {
  routeAddEdit: BasicPermissionScope;
  routeReorder: BasicPermissionScope;
  routeDelete: BasicPermissionScope;
  expenseCreate: BasicPermissionScope;
  expenseEdit: ExpenseMutationScope;
  expenseDelete: ExpenseMutationScope;
  settlementRecord: SettlementPermissionScope;
}

export const SUPPORTED_CURRENCIES = [
  "INR",
  "USD",
  "EUR",
  "GBP",
  "AED",
  "THB",
  "SGD",
  "JPY",
  "AUD",
  "CAD",
  "KWD",
] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export interface TripSummaryDTO {
  id: string;
  name: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  baseCurrency: SupportedCurrency;
  timezone: string;
  tripType: TripType;
  permissionPreset: PermissionPreset;
  permissionsPolicy: TripPermissionsPolicy;
  budgetMinor: number | null;
  inviteCode: string;
  status: TripStatus;
  closedAt: string | null;
  routeVersion: number;
  eventVersion: number;
  isDemo: boolean;
  hasExpenses: boolean;
  createdAt: string;
}

export interface TripMemberDTO {
  id: string;
  tripId: string;
  displayName: string;
  email: string | null;
  upiId: string | null;
  avatarColor: string;
  role: MemberRole;
  isCreator: boolean;
  status: MemberStatus;
  joinedAt: string;
  leftAt: string | null;
  entryStopId: string | null;
  exitStopId: string | null;
}

export interface RouteStopDTO {
  id: string;
  tripId: string;
  name: string;
  stopRole: StopRole;
  legPhase: LegPhase;
  orderIndex: number;
  arrivalAt: string | null;
  departureAt: string | null;
  durationMinutes: number | null;
  notes: string | null;
  lat: number | null;
  lng: number | null;
  version: number;
  stopSpendMinor: number;
}

export interface RouteLegVariantDTO {
  id: string;
  tripId: string;
  legId: string;
  label: string;
  travelMode: TravelMode;
  memberIds: string[];
}

export interface RouteLegDTO {
  id: string;
  tripId: string;
  fromStopId: string;
  toStopId: string;
  legPhase: LegPhase;
  travelMode: TravelMode;
  estimatedMinutes: number | null;
  notes: string | null;
  variants: RouteLegVariantDTO[];
}

export interface ExpenseSplitDTO {
  id: string;
  expenseId: string;
  memberId: string;
  shareAmountMinor: number;
  rawWeightOrBps: number | null;
  isAdminOverride: boolean;
}

export interface ExpenseDTO {
  id: string;
  tripId: string;
  title: string;
  category: ExpenseCategory;
  amountMinor: number;
  originalAmountMinor: number;
  originalCurrency: SupportedCurrency;
  fxRateMicros: number;
  incurredAt: string;
  incurredPrecision: IncurredPrecision;
  isAdvanceFixed: boolean;
  paidByMemberId: string;
  splitType: SplitType;
  stopId: string | null;
  notes: string | null;
  version: number;
  createdByMemberId: string;
  createdAt: string;
  splits: ExpenseSplitDTO[];
}

export interface SettlementPaymentDTO {
  id: string;
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  paidAt: string;
  recordedByMemberId: string;
  note: string | null;
  voidedAt: string | null;
}

export interface SuggestedTransferDTO {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}

export interface MemberBalanceDTO {
  memberId: string;
  displayName: string;
  avatarColor: string;
  role: MemberRole;
  isCreator: boolean;
  status: MemberStatus;
  upiId: string | null;
  expensePaidMinor: number;
  expenseConsumedMinor: number;
  settlementsPaidOutMinor: number;
  settlementsReceivedMinor: number;
  netBalanceMinor: number;
}

export interface CategoryBudgetDTO {
  id: string;
  tripId: string;
  category: ExpenseCategory;
  limitMinor: number;
}

export interface ActivityLogMetadata {
  kind: "EXPENSE" | "SETTLEMENT";
  event: "CREATED" | "UPDATED" | "DELETED" | "PAID" | "VOIDED";
  expenseId?: string;
  paymentId?: string;
  title?: string;
  category?: ExpenseCategory;
  amountMinor: number;
  createdByMemberId?: string;
  paidByMemberId?: string;
  paidByName?: string;
  splitByMember?: Record<string, number>;
  fromMemberId?: string;
  fromName?: string;
  toMemberId?: string;
  toName?: string;
}

export interface ActivityLogDTO {
  id: string;
  tripId: string;
  actorMemberId: string | null;
  actorName: string;
  action: string;
  summary: string;
  involvedMemberIds: string[] | null;
  metadata: ActivityLogMetadata | null;
  createdAt: string;
}

export interface PersonalSettlementSummaryDTO {
  totalToGiveMinor: number;
  totalToReceiveMinor: number;
  overallNetMinor: number;
  toGiveTransfers: SuggestedTransferDTO[];
  toReceiveTransfers: SuggestedTransferDTO[];
}

export interface TripMessageDTO {
  id: string;
  tripId: string;
  senderMemberId: string;
  senderName: string;
  senderAvatarColor: string;
  senderRole: MemberRole;
  senderIsCreator: boolean;
  senderStatus: MemberStatus;
  body: string;
  createdAt: string;
}

export interface TripWorkspaceDTO {
  trip: TripSummaryDTO;
  currentMember: TripMemberDTO | null;
  members: TripMemberDTO[];
  stops: RouteStopDTO[];
  legs: RouteLegDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
  categoryBudgets: CategoryBudgetDTO[];
  balances: MemberBalanceDTO[];
  suggestedSettlements: SuggestedTransferDTO[];
  activityLogs: ActivityLogDTO[];
  messages: TripMessageDTO[];
}

export interface CategoryAnalyticsDTO {
  category: ExpenseCategory;
  totalMinor: number;
  percentageBps: number;
  budgetLimitMinor: number | null;
  expenseCount: number;
}

export interface DayTrendDTO {
  date: string;
  label: string;
  totalMinor: number;
  cumulativeMinor: number;
  expenseCount: number;
}

export interface MemberAnalyticsDTO {
  memberId: string;
  displayName: string;
  status: MemberStatus;
  paidMinor: number;
  consumedMinor: number;
  netExpenseDeltaMinor: number;
  settlementsPaidOutMinor: number;
  settlementsReceivedMinor: number;
  remainingBalanceMinor: number;
}

export interface StopAnalyticsDTO {
  stopId: string | null;
  stopName: string;
  totalMinor: number;
  expenseCount: number;
}

export interface AnalyticsDTO {
  tripId: string;
  baseCurrency: SupportedCurrency;
  totalCostMinor: number;
  perPersonAverageMinor: number;
  budgetMinor: number | null;
  memberCount: number;
  activeMemberCount: number;
  expenseCount: number;
  categoryBreakdown: CategoryAnalyticsDTO[];
  dayWiseTrend: DayTrendDTO[];
  memberBreakdown: MemberAnalyticsDTO[];
  stopBreakdown: StopAnalyticsDTO[];
  suggestedSettlements: SuggestedTransferDTO[];
  recordedSettlements: SettlementPaymentDTO[];
}

export interface StopGuideDTO {
  stopId: string;
  stopName: string;
  travelSummary: string;
  placesToVisit: string[];
  localFoods: string[];
  practicalTips: string[];
  source: "gemini" | "curated";
  generatedAt: string;
}

export interface SyncStatusDTO {
  changed: boolean;
  eventVersion: number;
  routeVersion: number;
}

export interface UserTripListItemDTO {
  tripId: string;
  name: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  baseCurrency: SupportedCurrency;
  tripType: TripType;
  status: TripStatus;
  inviteCode: string;
  isDemo: boolean;
  memberRole: MemberRole;
  isCreator: boolean;
  memberStatus: MemberStatus;
  displayName: string;
  memberCount: number;
}

export interface PlaceSuggestionDTO {
  shortName: string;
  subtitle: string;
  displayName: string;
  lat: number;
  lng: number;
}

export interface SessionInfoDTO {
  authenticated: boolean;
  secretCode: string | null;
  tripCount: number;
}

export interface RecoverSessionResponseDTO {
  secretCode: string;
  trips: UserTripListItemDTO[];
}

export interface SendMessageResponseDTO {
  message: TripMessageDTO;
  eventVersion: number;
}
