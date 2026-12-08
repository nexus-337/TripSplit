import { z } from "zod";
import { isValidIanaTimeZone } from "@/domain/eligibility";
import {
  BASIC_PERMISSION_SCOPES,
  EXPENSE_CATEGORIES,
  EXPENSE_MUTATION_SCOPES,
  INCURRED_PRECISIONS,
  LEG_PHASES,
  MEMBER_ROLES,
  MEMBER_STATUSES,
  PERMISSION_PRESETS,
  SETTLEMENT_PERMISSION_SCOPES,
  SPLIT_TYPES,
  SUPPORTED_CURRENCIES,
  TRAVEL_MODES,
  TRIP_TYPES,
} from "./types";

const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;
export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

/**
 * Upper bounds compatible with PostgreSQL 64-bit signed `bigint` (mode: "number")
 * while staying comfortably inside IEEE-754 MAX_SAFE_INTEGER.
 */
export const MAX_MONEY_MINOR = 900_000_000_000;
export const MAX_FX_RATE_MICROS = 1_000_000_000;
export const MAX_SPLIT_WEIGHT_OR_BPS = 10_000_000;
export const MAX_VERSION = 2_000_000_000;

export const UPI_ID_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9]{2,64}$/;

const optionalUpiSchema = z
  .string()
  .trim()
  .max(100)
  .refine((val) => val === "" || UPI_ID_REGEX.test(val), {
    message: "Invalid UPI ID format (expected e.g. name@okaxis)",
  });

const nullableUpiSchema = z
  .string()
  .trim()
  .max(100)
  .refine((val) => val === "" || UPI_ID_REGEX.test(val), {
    message: "Invalid UPI ID format (expected e.g. name@okaxis)",
  })
  .nullable();

const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .refine(isValidIanaTimeZone, {
    message: "Timezone must be a valid IANA timezone identifier (e.g. Asia/Kolkata)",
  });

export const permissionsPolicySchema = z.object({
  routeAddEdit: z.enum(BASIC_PERMISSION_SCOPES),
  routeReorder: z.enum(BASIC_PERMISSION_SCOPES),
  routeDelete: z.enum(BASIC_PERMISSION_SCOPES),
  expenseCreate: z.enum(BASIC_PERMISSION_SCOPES),
  expenseEdit: z.enum(EXPENSE_MUTATION_SCOPES),
  expenseDelete: z.enum(EXPENSE_MUTATION_SCOPES),
  settlementRecord: z.enum(SETTLEMENT_PERMISSION_SCOPES),
});

export const createTripSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Trip name must be at least 2 characters")
      .max(100),
    origin: z.string().trim().min(2, "Origin is required").max(100),
    destination: z.string().trim().min(2, "Destination is required").max(100),
    originLat: z.number().min(-90).max(90).nullable().optional(),
    originLng: z.number().min(-180).max(180).nullable().optional(),
    destinationLat: z.number().min(-90).max(90).nullable().optional(),
    destinationLng: z.number().min(-180).max(180).nullable().optional(),
    startDate: z.string().regex(dateOnlyRegex, "Start date must be YYYY-MM-DD"),
    endDate: z.string().regex(dateOnlyRegex, "End date must be YYYY-MM-DD"),
    baseCurrency: z.enum(SUPPORTED_CURRENCIES).default("INR"),
    timezone: ianaTimezoneSchema.default("Asia/Kolkata"),
    tripType: z.enum(TRIP_TYPES).default("ONE_WAY"),
    returnTravelMode: z.enum(TRAVEL_MODES).default("TRAIN"),
    permissionPreset: z.enum(PERMISSION_PRESETS).default("BALANCED"),
    permissionsPolicy: permissionsPolicySchema.optional(),
    budgetMinor: z
      .number()
      .int()
      .positive()
      .max(MAX_MONEY_MINOR, "Budget exceeds maximum supported amount")
      .nullable()
      .optional(),
    initialTravelMode: z.enum(TRAVEL_MODES).default("TRAIN"),
    creatorName: z.string().trim().min(1, "Your name is required").max(60),
    creatorEmail: z.string().trim().email().optional().or(z.literal("")),
    creatorUpiId: optionalUpiSchema.optional(),
  })
  .refine((data) => data.endDate >= data.startDate, {
    message: "End date must be on or after start date",
    path: ["endDate"],
  });

export const updateTripSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    startDate: z.string().regex(dateOnlyRegex).optional(),
    endDate: z.string().regex(dateOnlyRegex).optional(),
    baseCurrency: z.enum(SUPPORTED_CURRENCIES).optional(),
    timezone: ianaTimezoneSchema.optional(),
    budgetMinor: z
      .number()
      .int()
      .positive()
      .max(MAX_MONEY_MINOR, "Budget exceeds maximum supported amount")
      .nullable()
      .optional(),
    permissionPreset: z.enum(PERMISSION_PRESETS).optional(),
    permissionsPolicy: permissionsPolicySchema.optional(),
    categoryBudgets: z
      .array(
        z.object({
          category: z.enum(EXPENSE_CATEGORIES),
          limitMinor: z
            .number()
            .int()
            .positive()
            .max(MAX_MONEY_MINOR, "Category budget exceeds maximum supported amount"),
        }),
      )
      .refine(
        (items) => new Set(items.map((b) => b.category)).size === items.length,
        { message: "Duplicate category budgets are not allowed" },
      )
      .optional(),
  })
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return data.endDate >= data.startDate;
      }
      return true;
    },
    { message: "End date must be on or after start date", path: ["endDate"] },
  );

export const joinTripSchema = z.object({
  inviteCode: z.string().trim().min(4).max(20),
  displayName: z.string().trim().min(1, "Display name is required").max(60),
  email: z.string().trim().email().optional().or(z.literal("")),
  upiId: optionalUpiSchema.optional(),
});

export const demoSwitchSchema = z.object({
  memberId: z.string().uuid(),
});

export const updateMemberSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  role: z.enum(MEMBER_ROLES).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
  joinedAt: z.string().datetime().optional(),
  leftAt: z.string().datetime().nullable().optional(),
  entryStopId: z.string().uuid().nullable().optional(),
  exitStopId: z.string().uuid().nullable().optional(),
  upiId: nullableUpiSchema.optional(),
});

export const createStopSchema = z.object({
  name: z.string().trim().min(2, "Stop name is required").max(120),
  insertAfterStopId: z.string().uuid().optional(),
  legPhase: z.enum(LEG_PHASES).optional(),
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  incomingTravelMode: z.enum(TRAVEL_MODES).default("CAR"),
  outgoingTravelMode: z.enum(TRAVEL_MODES).default("CAR"),
  arrivalAt: z.string().datetime().nullable().optional(),
  departureAt: z.string().datetime().nullable().optional(),
  durationMinutes: z.number().int().nonnegative().max(525600).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export const updateStopSchema = z.object({
  expectedVersion: z.number().int().nonnegative().max(MAX_VERSION),
  name: z.string().trim().min(2).max(120).optional(),
  arrivalAt: z.string().datetime().nullable().optional(),
  departureAt: z.string().datetime().nullable().optional(),
  durationMinutes: z.number().int().nonnegative().max(525600).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export const deleteStopSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  bridgedTravelMode: z.enum(TRAVEL_MODES).optional(),
});

export const reorderRouteSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  orderedStopIds: z.array(z.string().uuid()).min(2),
});

export const convertTripTypeSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  action: z.enum(["ENABLE_ROUND_TRIP", "MIRROR_OUTBOUND", "CONVERT_TO_ONE_WAY"]),
  returnTravelMode: z.enum(TRAVEL_MODES).default("TRAIN"),
});

export const updateLegSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  travelMode: z.enum(TRAVEL_MODES),
  estimatedMinutes: z.number().int().nonnegative().max(100000).nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
});

export const upsertLegVariantSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
  variantId: z.string().uuid().optional(),
  label: z.string().trim().min(1).max(80),
  travelMode: z.enum(TRAVEL_MODES),
  memberIds: z.array(z.string().uuid()).min(1, "Select at least one member"),
});

export const deleteLegVariantSchema = z.object({
  expectedRouteVersion: z.number().int().nonnegative().max(MAX_VERSION),
});

export const expenseParticipantInputSchema = z.object({
  memberId: z.string().uuid(),
  exactAmountMinor: z
    .number()
    .int()
    .nonnegative()
    .max(MAX_MONEY_MINOR, "Split amount exceeds maximum supported amount")
    .optional(),
  rawWeightOrBps: z
    .number()
    .int()
    .nonnegative()
    .max(MAX_SPLIT_WEIGHT_OR_BPS, "Split weight exceeds maximum supported value")
    .optional(),
  isAdminOverride: z.boolean().optional(),
});

export const createExpenseSchema = z.object({
  title: z.string().trim().min(1, "Expense title is required").max(120),
  category: z.enum(EXPENSE_CATEGORIES),
  originalAmountMinor: z
    .number()
    .int()
    .positive("Amount must be greater than zero")
    .max(MAX_MONEY_MINOR, "Amount exceeds maximum supported limit"),
  originalCurrency: z.enum(SUPPORTED_CURRENCIES),
  fxRateMicros: z
    .number()
    .int()
    .positive()
    .max(MAX_FX_RATE_MICROS, "FX rate exceeds maximum supported limit")
    .default(1_000_000),
  incurredAt: z.string().datetime(),
  incurredPrecision: z.enum(INCURRED_PRECISIONS).default("TIMESTAMP"),
  isAdvanceFixed: z.boolean().default(false),
  paidByMemberId: z.string().uuid(),
  splitType: z.enum(SPLIT_TYPES),
  stopId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  participants: z
    .array(expenseParticipantInputSchema)
    .min(1, "Select at least one participant"),
});

export const updateExpenseSchema = createExpenseSchema.extend({
  expectedVersion: z.number().int().nonnegative().max(MAX_VERSION),
});

export const recordSettlementSchema = z
  .object({
    fromMemberId: z.string().uuid(),
    toMemberId: z.string().uuid(),
    amountMinor: z
      .number()
      .int()
      .positive()
      .max(MAX_MONEY_MINOR, "Settlement amount exceeds maximum supported limit"),
    note: z.string().trim().max(250).nullable().optional(),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
  })
  .refine((data) => data.fromMemberId !== data.toMemberId, {
    message: "Payer and recipient must be different members",
    path: ["toMemberId"],
  });

export const sendTripMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(1500, "Message cannot exceed 1500 characters"),
});

export const recoverSessionSchema = z.object({
  secretCode: z
    .string()
    .trim()
    .min(6, "Enter your secret login code")
    .max(64, "Invalid secret login code"),
});

export type CreateTripInput = z.infer<typeof createTripSchema>;
export type UpdateTripInput = z.infer<typeof updateTripSchema>;
export type JoinTripInput = z.infer<typeof joinTripSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type CreateStopInput = z.infer<typeof createStopSchema>;
export type UpdateStopInput = z.infer<typeof updateStopSchema>;
export type DeleteStopInput = z.infer<typeof deleteStopSchema>;
export type ReorderRouteInput = z.infer<typeof reorderRouteSchema>;
export type ConvertTripTypeInput = z.infer<typeof convertTripTypeSchema>;
export type UpdateLegInput = z.infer<typeof updateLegSchema>;
export type UpsertLegVariantInput = z.infer<typeof upsertLegVariantSchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type RecordSettlementInput = z.infer<typeof recordSettlementSchema>;
export type SendTripMessageInput = z.infer<typeof sendTripMessageSchema>;
export type RecoverSessionInput = z.infer<typeof recoverSessionSchema>;
