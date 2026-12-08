import type {
  PermissionPreset,
  TripMemberDTO,
  TripPermissionsPolicy,
  TripStatus,
} from "@/contracts/types";

export const PRESET_POLICIES: Record<
  Exclude<PermissionPreset, "CUSTOM">,
  TripPermissionsPolicy
> = {
  BALANCED: {
    routeAddEdit: "ALL_MEMBERS",
    routeReorder: "ALL_MEMBERS",
    routeDelete: "ADMIN_ONLY",
    expenseCreate: "ALL_MEMBERS",
    expenseEdit: "OWNER_AND_ADMIN",
    expenseDelete: "OWNER_AND_ADMIN",
    settlementRecord: "INVOLVED_AND_ADMIN",
  },
  STRICT_ADMIN: {
    routeAddEdit: "ADMIN_ONLY",
    routeReorder: "ADMIN_ONLY",
    routeDelete: "ADMIN_ONLY",
    expenseCreate: "ALL_MEMBERS",
    expenseEdit: "OWNER_AND_ADMIN",
    expenseDelete: "OWNER_AND_ADMIN",
    settlementRecord: "INVOLVED_AND_ADMIN",
  },
  OPEN_COLLAB: {
    routeAddEdit: "ALL_MEMBERS",
    routeReorder: "ALL_MEMBERS",
    routeDelete: "ALL_MEMBERS",
    expenseCreate: "ALL_MEMBERS",
    expenseEdit: "OWNER_AND_ADMIN",
    expenseDelete: "OWNER_AND_ADMIN",
    settlementRecord: "INVOLVED_AND_ADMIN",
  },
};

export function resolvePermissionsPolicy(
  preset: PermissionPreset,
  policy?: Partial<TripPermissionsPolicy> | null,
): TripPermissionsPolicy {
  if (preset !== "CUSTOM") {
    return PRESET_POLICIES[preset];
  }
  return {
    ...PRESET_POLICIES.BALANCED,
    ...(policy ?? {}),
  };
}

export interface EvaluatedTripPermissions {
  isEffectiveAdmin: boolean;
  isCreator: boolean;
  canToggleTripStatus: boolean;
  canEditTripSettings: boolean;
  canEditPermissionsPolicy: boolean;
  canManageMembers: boolean;
  canAddEditRoute: boolean;
  canReorderRoute: boolean;
  canDeleteStop: boolean;
  canCreateExpense: boolean;
  canOverrideEligibility: boolean;
  canLeaveSelf: boolean;
  canSendMessage: boolean;
  canEditExpense: (expense: {
    createdByMemberId: string;
    paidByMemberId: string;
  }) => boolean;
  canDeleteExpense: (expense: {
    createdByMemberId: string;
    paidByMemberId: string;
  }) => boolean;
  canRecordSettlement: (transfer: {
    fromMemberId: string;
    toMemberId: string;
  }) => boolean;
  canVoidSettlement: (payment: {
    fromMemberId: string;
    toMemberId: string;
    recordedByMemberId: string;
  }) => boolean;
}

/**
 * Pure RBAC policy evaluator shared identically between server enforcement and UI controls.
 * Key invariants:
 * - Only active members with ADMIN role retain Admin powers (LEFT strips Admin rights).
 * - Only the Trip Creator (active) can edit permissionPreset / permissionsPolicy.
 * - CLOSED trips block all route & expense mutations while still permitting settlements.
 * - LEFT members cannot mutate route/expenses, and can settle only their own transfers
 *   unless settlementRecord === "ADMIN_ONLY".
 */
export function evaluateTripPermissions(params: {
  tripStatus: TripStatus;
  preset: PermissionPreset;
  policy?: Partial<TripPermissionsPolicy> | null;
  member: Pick<TripMemberDTO, "id" | "role" | "isCreator" | "status"> | null;
}): EvaluatedTripPermissions {
  const { tripStatus, preset, policy, member } = params;
  const resolved = resolvePermissionsPolicy(preset, policy);

  if (!member) {
    return {
      isEffectiveAdmin: false,
      isCreator: false,
      canToggleTripStatus: false,
      canEditTripSettings: false,
      canEditPermissionsPolicy: false,
      canManageMembers: false,
      canAddEditRoute: false,
      canReorderRoute: false,
      canDeleteStop: false,
      canCreateExpense: false,
      canOverrideEligibility: false,
      canLeaveSelf: false,
      canSendMessage: false,
      canEditExpense: () => false,
      canDeleteExpense: () => false,
      canRecordSettlement: () => false,
      canVoidSettlement: () => false,
    };
  }

  const isTripActive = tripStatus === "ACTIVE";
  const isMemberActive = member.status === "ACTIVE";
  const isEffectiveAdmin = member.role === "ADMIN" && isMemberActive;

  return {
    isEffectiveAdmin,
    isCreator: member.isCreator,
    canToggleTripStatus: isEffectiveAdmin,
    canEditTripSettings: isTripActive && isEffectiveAdmin,
    canEditPermissionsPolicy: isTripActive && member.isCreator && isMemberActive,
    canManageMembers: isTripActive && isEffectiveAdmin,
    canAddEditRoute:
      isTripActive &&
      isMemberActive &&
      (isEffectiveAdmin || resolved.routeAddEdit === "ALL_MEMBERS"),
    canReorderRoute:
      isTripActive &&
      isMemberActive &&
      (isEffectiveAdmin || resolved.routeReorder === "ALL_MEMBERS"),
    canDeleteStop:
      isTripActive &&
      isMemberActive &&
      (isEffectiveAdmin || resolved.routeDelete === "ALL_MEMBERS"),
    canCreateExpense:
      isTripActive &&
      isMemberActive &&
      (isEffectiveAdmin || resolved.expenseCreate === "ALL_MEMBERS"),
    canOverrideEligibility: isTripActive && isEffectiveAdmin,
    canLeaveSelf: isTripActive && isMemberActive && !member.isCreator,
    canSendMessage: true,

    canEditExpense: (expense) => {
      if (!isTripActive || !isMemberActive) return false;
      if (isEffectiveAdmin) return true;
      if (resolved.expenseEdit === "ALL_MEMBERS") return true;
      if (resolved.expenseEdit === "OWNER_AND_ADMIN") {
        return (
          expense.createdByMemberId === member.id ||
          expense.paidByMemberId === member.id
        );
      }
      return false;
    },

    canDeleteExpense: (expense) => {
      if (!isTripActive || !isMemberActive) return false;
      if (isEffectiveAdmin) return true;
      if (resolved.expenseDelete === "ALL_MEMBERS") return true;
      if (resolved.expenseDelete === "OWNER_AND_ADMIN") {
        return (
          expense.createdByMemberId === member.id ||
          expense.paidByMemberId === member.id
        );
      }
      return false;
    },

    canRecordSettlement: (transfer) => {
      if (isEffectiveAdmin) return true;
      if (resolved.settlementRecord === "ADMIN_ONLY") return false;
      const isInvolved =
        transfer.fromMemberId === member.id || transfer.toMemberId === member.id;
      if (!isMemberActive) {
        return isInvolved;
      }
      if (resolved.settlementRecord === "ALL_MEMBERS") return true;
      return isInvolved;
    },

    canVoidSettlement: (payment) => {
      if (isEffectiveAdmin) return true;
      if (resolved.settlementRecord === "ADMIN_ONLY") return false;
      const isInvolved =
        payment.fromMemberId === member.id || payment.toMemberId === member.id;
      if (!isMemberActive) {
        return isInvolved;
      }
      if (resolved.settlementRecord === "ALL_MEMBERS") return true;
      return isInvolved || payment.recordedByMemberId === member.id;
    },
  };
}
