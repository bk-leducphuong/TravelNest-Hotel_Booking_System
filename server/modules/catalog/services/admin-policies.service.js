const ApiError = require('@shared/ApiError');
const { auditService } = require('@platform/audit');
const hotelRepository = require('../repositories/hotel.repository');

/**
 * Hotel policies for the back-office (includes inactive rows).
 */
async function listPolicies(hotelId) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const policies = await hotelRepository.findPoliciesForAdmin(hotelId);
  return { policies };
}

/**
 * Create a hotel policy. Audited.
 */
async function createPolicy(hotelId, payload = {}, { actorUserId, requestId } = {}) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const policy = await hotelRepository.createPolicy({
    hotelId,
    policyType: payload.policyType,
    title: payload.title,
    description: payload.description,
    displayOrder: payload.displayOrder,
    icon: payload.icon,
    isActive: payload.isActive,
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'policy.created',
    entityType: 'hotel_policy',
    entityId: policy.id,
    hotelId,
    after: policy.toJSON ? policy.toJSON() : policy,
    requestId,
  });

  return { policy };
}

/** Input field -> hotel_policies column. */
const EDITABLE_FIELDS = {
  policyType: 'policy_type',
  title: 'title',
  description: 'description',
  displayOrder: 'display_order',
  icon: 'icon',
  isActive: 'is_active',
};

/**
 * Update a hotel policy. Scoped to the hotel. Audited.
 */
async function updatePolicy(hotelId, policyId, payload = {}, { actorUserId, requestId } = {}) {
  const existing = await hotelRepository.findPolicyByIdAndHotelId(policyId, hotelId);

  if (!existing) {
    throw new ApiError(404, 'POLICY_NOT_FOUND', 'Policy not found');
  }

  const values = {};
  for (const [input, column] of Object.entries(EDITABLE_FIELDS)) {
    if (payload[input] !== undefined) {
      values[column] = payload[input];
    }
  }

  if (Object.keys(values).length === 0) {
    throw new ApiError(
      400,
      'NO_POLICY_CHANGES',
      `No editable fields provided (${Object.keys(EDITABLE_FIELDS).join(', ')})`
    );
  }

  await hotelRepository.updatePolicy(policyId, values);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'policy.updated',
    entityType: 'hotel_policy',
    entityId: policyId,
    hotelId,
    before: existing.toJSON ? existing.toJSON() : existing,
    after: values,
    requestId,
  });

  const policy = await hotelRepository.findPolicyByIdAndHotelId(policyId, hotelId);
  return { policy };
}

/**
 * Soft-delete a hotel policy (mark inactive). Scoped to the hotel. Audited.
 */
async function deletePolicy(hotelId, policyId, { actorUserId, requestId } = {}) {
  const existing = await hotelRepository.findPolicyByIdAndHotelId(policyId, hotelId);

  if (!existing) {
    throw new ApiError(404, 'POLICY_NOT_FOUND', 'Policy not found');
  }

  await hotelRepository.deactivatePolicy(policyId);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'policy.deleted',
    entityType: 'hotel_policy',
    entityId: policyId,
    hotelId,
    before: existing.toJSON ? existing.toJSON() : existing,
    after: { is_active: false },
    requestId,
  });

  return { policyId, hotelId };
}

module.exports = { listPolicies, createPolicy, updatePolicy, EDITABLE_FIELDS, deletePolicy };
