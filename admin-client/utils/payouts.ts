/**
 * Payout helpers mirrored from the server domain
 * (`server/modules/payout/domain/payout-rules.js`).
 */

export const PAYOUT_STATUSES = [
  "pending",
  "processing",
  "retry_scheduled",
  "paid",
  "failed",
  "cancelled",
] as const;

// `retry_scheduled` is written by the transfer service; the UI only offers it
// as a source state (retry now / give up / cancel), never as a manual target.
const PAYOUT_TRANSITIONS: Record<string, string[]> = {
  pending: ["processing", "paid", "failed", "cancelled"],
  processing: ["paid", "failed"],
  retry_scheduled: ["processing", "failed", "cancelled"],
  failed: ["pending", "processing", "cancelled"],
  paid: [],
  cancelled: [],
};

export const ONBOARDING_STATUSES = [
  "not_started",
  "pending",
  "completed",
  "restricted",
  "disabled",
] as const;

type TagType = "primary" | "success" | "info" | "warning" | "danger";

export function payoutStatusTagType(status: string): TagType {
  switch (status) {
    case "paid":
      return "success";
    case "pending":
    case "processing":
    case "retry_scheduled":
      return "warning";
    case "failed":
    case "cancelled":
      return "danger";
    default:
      return "info";
  }
}

export function payoutTransitions(from: string): string[] {
  return PAYOUT_TRANSITIONS[from] ?? [];
}

export function canProcessPayout(status: string, nextRetryAt?: string | null): boolean {
  if (status === "pending") return true;
  if (status !== "retry_scheduled") return false;
  // Respect the automatic backoff; an admin can still force via the API.
  return !nextRetryAt || new Date(nextRetryAt).getTime() <= Date.now();
}

export function onboardingStatusTagType(status: string): TagType {
  switch (status) {
    case "completed":
      return "success";
    case "pending":
      return "warning";
    case "restricted":
    case "disabled":
      return "danger";
    default:
      return "info";
  }
}

export function isAccountPayoutReady(
  account: { payouts_enabled?: boolean; onboarding_status?: string } | null | undefined
): boolean {
  return Boolean(account?.payouts_enabled) && account?.onboarding_status === "completed";
}

const PAYOUT_NOTIFICATION_TYPES = new Set([
  "payout_completed",
  "payout_failed",
]);

/** True when a realtime notification should refresh the payouts views. */
export function isPayoutNotification(
  notification: { notification_type?: string } | null | undefined
): boolean {
  return Boolean(
    notification?.notification_type &&
    PAYOUT_NOTIFICATION_TYPES.has(notification.notification_type)
  );
}
