/**
 * Guest-facing presentation of a resolved cancellation rule.
 *
 * The API returns the same shape at hotel level (the hotel-wide default) and
 * on each room (the room override, or the inherited hotel default). These
 * helpers only pick keys/params; the caller supplies `$t`.
 */

export function cancellationBadgeKey(rule) {
  if (!rule?.isRefundable) return 'hotelDetails.cancellation.badgeNonRefundable';

  const before = Number(rule.refundPercentBeforeDeadline);
  const freeBeforeDeadline = rule.freeCancellationUntilHoursBeforeCheckin != null && before >= 100;
  const freeAnytime = rule.freeCancellationUntilHoursBeforeCheckin == null && before >= 100;

  return freeBeforeDeadline || freeAnytime
    ? 'hotelDetails.cancellation.badgeFree'
    : 'hotelDetails.cancellation.badgeRefundable';
}

export function cancellationShortDetail(rule) {
  if (!rule?.isRefundable) return null;

  const hours = rule.freeCancellationUntilHoursBeforeCheckin;
  if (hours != null) {
    return { key: 'hotelDetails.cancellation.shortUntil', params: { hours } };
  }

  return { key: 'hotelDetails.cancellation.shortAnytime', params: {} };
}

/**
 * Full list of policy lines for the policy section. Percentages come from the
 * same rule the booking/cancellation flow uses, so the page cannot invent a
 * refund the server would not honour.
 */
export function cancellationDetailItems(rule) {
  if (!rule) return [];

  if (!rule.isRefundable) {
    return [{ key: 'hotelDetails.cancellation.nonRefundableDetail', params: {} }];
  }

  const hours = rule.freeCancellationUntilHoursBeforeCheckin;
  const before = Number(rule.refundPercentBeforeDeadline);
  const after = Number(rule.refundPercentAfterDeadline);
  const items = [];

  if (hours == null) {
    items.push(
      before >= 100
        ? { key: 'hotelDetails.cancellation.freeAnytime', params: {} }
        : { key: 'hotelDetails.cancellation.refundAnytime', params: { percent: before } }
    );
    return items;
  }

  items.push(
    before >= 100
      ? { key: 'hotelDetails.cancellation.freeUntil', params: { hours } }
      : { key: 'hotelDetails.cancellation.partialUntil', params: { percent: before, hours } }
  );

  if (Number.isFinite(after)) {
    items.push({
      key: 'hotelDetails.cancellation.refundAfterDeadline',
      params: { percent: after },
    });
  }

  return items;
}
