import { describe, it, expect } from 'vitest';
import {
  cancellationBadgeKey,
  cancellationShortDetail,
  cancellationDetailItems,
} from '@/utils/cancellationPresentation';

const rule = (overrides = {}) => ({
  isRefundable: true,
  freeCancellationUntilHoursBeforeCheckin: 48,
  refundPercentBeforeDeadline: 100,
  refundPercentAfterDeadline: 50,
  ...overrides,
});

describe('cancellationPresentation', () => {
  it('badges free cancellation when the full stay is refundable before the deadline', () => {
    expect(cancellationBadgeKey(rule())).toBe('hotelDetails.cancellation.badgeFree');
  });

  it('badges a partial refund as refundable rather than free', () => {
    expect(cancellationBadgeKey(rule({ refundPercentBeforeDeadline: 80 }))).toBe(
      'hotelDetails.cancellation.badgeRefundable'
    );
  });

  it('badges non-refundable rules regardless of refund percentages', () => {
    expect(
      cancellationBadgeKey(
        rule({
          isRefundable: false,
          freeCancellationUntilHoursBeforeCheckin: null,
          refundPercentBeforeDeadline: 100,
          refundPercentAfterDeadline: 0,
        })
      )
    ).toBe('hotelDetails.cancellation.badgeNonRefundable');
  });

  it('summarises the deadline for the room card', () => {
    expect(cancellationShortDetail(rule())).toEqual({
      key: 'hotelDetails.cancellation.shortUntil',
      params: { hours: 48 },
    });
    expect(
      cancellationShortDetail(rule({ freeCancellationUntilHoursBeforeCheckin: null }))
    ).toEqual({ key: 'hotelDetails.cancellation.shortAnytime', params: {} });
    expect(cancellationShortDetail(rule({ isRefundable: false }))).toBeNull();
  });

  it('lists free cancellation plus the refund after the deadline', () => {
    expect(cancellationDetailItems(rule())).toEqual([
      { key: 'hotelDetails.cancellation.freeUntil', params: { hours: 48 } },
      { key: 'hotelDetails.cancellation.refundAfterDeadline', params: { percent: 50 } },
    ]);
  });

  it('lists a partial refund before the deadline', () => {
    expect(cancellationDetailItems(rule({ refundPercentBeforeDeadline: 75 }))).toEqual([
      { key: 'hotelDetails.cancellation.partialUntil', params: { percent: 75, hours: 48 } },
      { key: 'hotelDetails.cancellation.refundAfterDeadline', params: { percent: 50 } },
    ]);
  });

  it('treats a rule without a deadline as refundable anytime', () => {
    expect(
      cancellationDetailItems(
        rule({ freeCancellationUntilHoursBeforeCheckin: null, refundPercentAfterDeadline: 0 })
      )
    ).toEqual([{ key: 'hotelDetails.cancellation.freeAnytime', params: {} }]);
    expect(
      cancellationDetailItems(
        rule({
          freeCancellationUntilHoursBeforeCheckin: null,
          refundPercentBeforeDeadline: 60,
          refundPercentAfterDeadline: 0,
        })
      )
    ).toEqual([{ key: 'hotelDetails.cancellation.refundAnytime', params: { percent: 60 } }]);
  });

  it('explains non-refundable rules and ignores an empty rule', () => {
    expect(cancellationDetailItems(rule({ isRefundable: false }))).toEqual([
      { key: 'hotelDetails.cancellation.nonRefundableDetail', params: {} },
    ]);
    expect(cancellationDetailItems(null)).toEqual([]);
  });
});
