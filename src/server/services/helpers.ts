import crypto from "node:crypto";

export { type AuthContext, type DbOrTx, requireTripAndMember } from "./authGuard";
export { bumpTripVersions, recordActivity } from "./activityLogger";
export { mapMemberRow } from "./mappers";
export {
  loadTripFinancialSnapshot,
  loadTripMessagesSnapshot,
  loadTripWorkspaceDTO,
} from "./tripLoader";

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
