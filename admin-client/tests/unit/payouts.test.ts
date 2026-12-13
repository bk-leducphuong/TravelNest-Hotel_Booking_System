import { describe, it, expect } from "vitest";
import {
  canProcessPayout,
  isAccountPayoutReady,
  isPayoutNotification,
  onboardingStatusTagType,
  payoutStatusTagType,
  payoutTransitions,
} from "../../utils/payouts";

describe("payout helpers", () => {
  describe("payoutTransitions", () => {
    it("mirrors the server state machine", () => {
      expect(payoutTransitions("pending").sort()).toEqual([
        "cancelled",
        "failed",
        "paid",
        "processing",
      ]);
      expect(payoutTransitions("processing").sort()).toEqual(["failed", "paid"]);
      expect(payoutTransitions("retry_scheduled").sort()).toEqual([
        "cancelled",
        "failed",
        "processing",
      ]);
      expect(payoutTransitions("failed").sort()).toEqual(["cancelled", "pending", "processing"]);
    });

    it("treats paid/cancelled as terminal", () => {
      expect(payoutTransitions("paid")).toEqual([]);
      expect(payoutTransitions("cancelled")).toEqual([]);
    });
  });

  describe("canProcessPayout", () => {
    it("pending payouts can always be processed", () => {
      expect(canProcessPayout("pending")).toBe(true);
      expect(canProcessPayout("processing")).toBe(false);
      expect(canProcessPayout("paid")).toBe(false);
    });

    it("a scheduled retry is only processable once due", () => {
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const past = new Date(Date.now() - 60 * 1000).toISOString();

      expect(canProcessPayout("retry_scheduled", future)).toBe(false);
      expect(canProcessPayout("retry_scheduled", past)).toBe(true);
      expect(canProcessPayout("retry_scheduled", null)).toBe(true);
    });
  });

  describe("presentation", () => {
    it("maps payout statuses to tag types", () => {
      expect(payoutStatusTagType("paid")).toBe("success");
      expect(payoutStatusTagType("pending")).toBe("warning");
      expect(payoutStatusTagType("retry_scheduled")).toBe("warning");
      expect(payoutStatusTagType("failed")).toBe("danger");
    });

    it("maps onboarding statuses to tag types", () => {
      expect(onboardingStatusTagType("completed")).toBe("success");
      expect(onboardingStatusTagType("pending")).toBe("warning");
      expect(onboardingStatusTagType("restricted")).toBe("danger");
    });
  });

  describe("isAccountPayoutReady", () => {
    it("requires payouts enabled and completed onboarding", () => {
      expect(isAccountPayoutReady({ payouts_enabled: true, onboarding_status: "completed" })).toBe(true);
      expect(isAccountPayoutReady({ payouts_enabled: true, onboarding_status: "pending" })).toBe(false);
      expect(isAccountPayoutReady(null)).toBe(false);
    });
  });

  describe("isPayoutNotification", () => {
    it("matches only terminal payout notifications", () => {
      expect(
        isPayoutNotification({ notification_type: "payout_completed" })
      ).toBe(true);
      expect(isPayoutNotification({ notification_type: "payout_failed" })).toBe(
        true
      );
      expect(
        isPayoutNotification({ notification_type: "booking_confirmed" })
      ).toBe(false);
      expect(isPayoutNotification(null)).toBe(false);
    });
  });
});
