import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  ActivityLogMetadata,
  ExpenseCategory,
  IncurredPrecision,
  LegPhase,
  MemberRole,
  MemberStatus,
  PermissionPreset,
  SplitType,
  StopRole,
  SupportedCurrency,
  TravelMode,
  TripPermissionsPolicy,
  TripStatus,
  TripType,
} from "@/contracts/types";
import { PRESET_POLICIES } from "@/domain/permissions";

export const userAccounts = pgTable("user_accounts", {
  id: text("id").primaryKey(),
  secretCodeHash: text("secret_code_hash").notNull().unique(),
  secretCodeEncrypted: text("secret_code_encrypted").notNull(),
  tokenVersion: integer("token_version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
});

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("rate_limits_reset_at_idx").on(table.resetAt)],
);

export const trips = pgTable("trips", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  origin: text("origin").notNull(),
  destination: text("destination").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  baseCurrency: text("base_currency")
    .$type<SupportedCurrency>()
    .notNull()
    .default("INR"),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  tripType: text("trip_type").$type<TripType>().notNull().default("ONE_WAY"),
  permissionPreset: text("permission_preset")
    .$type<PermissionPreset>()
    .notNull()
    .default("BALANCED"),
  permissionsPolicy: jsonb("permissions_policy")
    .$type<TripPermissionsPolicy>()
    .notNull()
    .default(PRESET_POLICIES.BALANCED),
  budgetMinor: bigint("budget_minor", { mode: "number" }),
  inviteCode: text("invite_code").notNull().unique(),
  status: text("status").$type<TripStatus>().notNull().default("ACTIVE"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  routeVersion: integer("route_version").notNull().default(1),
  eventVersion: integer("event_version").notNull().default(1),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const routeStops = pgTable(
  "route_stops",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    stopRole: text("stop_role")
      .$type<StopRole>()
      .notNull()
      .default("INTERMEDIATE"),
    legPhase: text("leg_phase").$type<LegPhase>().notNull().default("OUTBOUND"),
    orderIndex: integer("order_index").notNull(),
    arrivalAt: timestamp("arrival_at", { withTimezone: true }),
    departureAt: timestamp("departure_at", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    notes: text("notes"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    uniqueIndex("route_stops_trip_order_uidx").on(table.tripId, table.orderIndex),
  ],
);

export const tripMembers = pgTable(
  "trip_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    userId: text("user_id"),
    displayName: text("display_name").notNull(),
    email: text("email"),
    upiId: text("upi_id"),
    avatarColor: text("avatar_color").notNull(),
    role: text("role").$type<MemberRole>().notNull().default("MEMBER"),
    isCreator: boolean("is_creator").notNull().default(false),
    status: text("status").$type<MemberStatus>().notNull().default("ACTIVE"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
    leftAt: timestamp("left_at", { withTimezone: true }),
    entryStopId: uuid("entry_stop_id").references(() => routeStops.id, {
      onDelete: "set null",
    }),
    exitStopId: uuid("exit_stop_id").references(() => routeStops.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("trip_members_trip_user_uidx")
      .on(table.tripId, table.userId)
      .where(sql`${table.userId} IS NOT NULL`),
    uniqueIndex("trip_members_creator_uidx")
      .on(table.tripId)
      .where(sql`${table.isCreator} IS TRUE`),
    index("trip_members_user_idx").on(table.userId),
  ],
);

export const routeLegs = pgTable(
  "route_legs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    fromStopId: uuid("from_stop_id")
      .notNull()
      .references(() => routeStops.id, { onDelete: "cascade" }),
    toStopId: uuid("to_stop_id")
      .notNull()
      .references(() => routeStops.id, { onDelete: "cascade" }),
    legPhase: text("leg_phase").$type<LegPhase>().notNull().default("OUTBOUND"),
    travelMode: text("travel_mode").$type<TravelMode>().notNull().default("CAR"),
    estimatedMinutes: integer("estimated_minutes"),
    notes: text("notes"),
  },
  (table) => [
    uniqueIndex("route_legs_pair_uidx").on(
      table.tripId,
      table.fromStopId,
      table.toStopId,
    ),
  ],
);

export const routeLegVariants = pgTable(
  "route_leg_variants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    legId: uuid("leg_id")
      .notNull()
      .references(() => routeLegs.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    travelMode: text("travel_mode").$type<TravelMode>().notNull(),
  },
  (table) => [
    unique("route_leg_variants_id_leg_uniq").on(table.id, table.legId),
    index("route_leg_variants_trip_idx").on(table.tripId),
    index("route_leg_variants_leg_idx").on(table.legId),
  ],
);

export const routeLegVariantMembers = pgTable(
  "route_leg_variant_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    variantId: uuid("variant_id").notNull(),
    legId: uuid("leg_id").notNull(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "cascade" }),
  },
  (table) => [
    foreignKey({
      name: "rlv_members_variant_leg_fk",
      columns: [table.variantId, table.legId],
      foreignColumns: [routeLegVariants.id, routeLegVariants.legId],
    }).onDelete("cascade"),
    uniqueIndex("route_leg_variant_members_leg_member_uidx").on(
      table.legId,
      table.memberId,
    ),
    index("route_leg_variant_members_variant_idx").on(table.variantId),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    category: text("category").$type<ExpenseCategory>().notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    originalAmountMinor: bigint("original_amount_minor", { mode: "number" }).notNull(),
    originalCurrency: text("original_currency")
      .$type<SupportedCurrency>()
      .notNull()
      .default("INR"),
    fxRateMicros: integer("fx_rate_micros").notNull().default(1_000_000),
    incurredAt: timestamp("incurred_at", { withTimezone: true }).notNull(),
    incurredPrecision: text("incurred_precision")
      .$type<IncurredPrecision>()
      .notNull()
      .default("TIMESTAMP"),
    isAdvanceFixed: boolean("is_advance_fixed").notNull().default(false),
    paidByMemberId: uuid("paid_by_member_id")
      .notNull()
      .references(() => tripMembers.id),
    splitType: text("split_type").$type<SplitType>().notNull().default("EQUAL"),
    stopId: uuid("stop_id").references(() => routeStops.id, {
      onDelete: "set null",
    }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdByMemberId: uuid("created_by_member_id")
      .notNull()
      .references(() => tripMembers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("expenses_trip_incurred_idx").on(table.tripId, table.incurredAt)],
);

export const expenseSplits = pgTable(
  "expense_splits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expenseId: uuid("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => tripMembers.id),
    shareAmountMinor: bigint("share_amount_minor", { mode: "number" }).notNull(),
    rawWeightOrBps: integer("raw_weight_or_bps"),
    isAdminOverride: boolean("is_admin_override").notNull().default(false),
  },
  (table) => [
    uniqueIndex("expense_splits_exp_member_uidx").on(table.expenseId, table.memberId),
  ],
);

export const categoryBudgets = pgTable(
  "category_budgets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    category: text("category").$type<ExpenseCategory>().notNull(),
    limitMinor: bigint("limit_minor", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("category_budgets_trip_cat_uidx").on(table.tripId, table.category),
  ],
);

export const settlementPayments = pgTable(
  "settlement_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    fromMemberId: uuid("from_member_id")
      .notNull()
      .references(() => tripMembers.id),
    toMemberId: uuid("to_member_id")
      .notNull()
      .references(() => tripMembers.id),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }).defaultNow().notNull(),
    recordedByMemberId: uuid("recorded_by_member_id")
      .notNull()
      .references(() => tripMembers.id),
    note: text("note"),
    idempotencyKey: text("idempotency_key"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("settlement_idempotency_uidx")
      .on(table.tripId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index("settlement_payments_trip_idx").on(table.tripId),
  ],
);

export const activityLogs = pgTable(
  "activity_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    actorMemberId: uuid("actor_member_id").references(() => tripMembers.id, {
      onDelete: "set null",
    }),
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    involvedMemberIds: jsonb("involved_member_ids").$type<string[] | null>(),
    metadata: jsonb("metadata").$type<ActivityLogMetadata | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("activity_logs_trip_created_idx").on(table.tripId, table.createdAt)],
);

export const geocodeCache = pgTable("geocode_cache", {
  queryKey: text("query_key").primaryKey(),
  displayName: text("display_name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const stopGuidesCache = pgTable("stop_guides_cache", {
  stopKey: text("stop_key").primaryKey(),
  payloadJson: text("payload_json").notNull(),
  source: text("source").$type<"gemini" | "curated">().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const tripMessages = pgTable(
  "trip_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    senderMemberId: uuid("sender_member_id")
      .notNull()
      .references(() => tripMembers.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("trip_messages_trip_created_idx").on(table.tripId, table.createdAt),
  ],
);
