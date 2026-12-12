const {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  PERMISSION_DESCRIPTIONS,
} = require('@platform/auth/permissions');

describe('payout permissions', () => {
  const permission = PERMISSIONS.PAYMENT_MANAGE_CONNECTED_ACCOUNTS;

  it('defines the hotel-scoped connected-account permission', () => {
    expect(permission).toBe('payment.manage_connected_accounts');
    expect(PERMISSION_DESCRIPTIONS[permission]).toBeTruthy();
  });

  it('grants owners connected-account management and payout processing', () => {
    expect(ROLE_PERMISSIONS.owner).toContain(permission);
    expect(ROLE_PERMISSIONS.owner).toContain(PERMISSIONS.PAYMENT_PROCESS);
  });

  it('does not grant managers or staff connected-account management', () => {
    expect(ROLE_PERMISSIONS.manager).not.toContain(permission);
    expect(ROLE_PERMISSIONS.staff).not.toContain(permission);
  });

  it('does not grant managers or staff payout processing', () => {
    expect(ROLE_PERMISSIONS.manager).not.toContain(PERMISSIONS.PAYMENT_PROCESS);
    expect(ROLE_PERMISSIONS.staff).not.toContain(PERMISSIONS.PAYMENT_PROCESS);
  });

  it('keeps payout processing and onboarding as distinct permissions', () => {
    expect(ROLE_PERMISSIONS.owner).toContain(PERMISSIONS.PAYMENT_READ);
    expect(ROLE_PERMISSIONS.owner).toContain(PERMISSIONS.PAYMENT_REFUND);
    expect(permission).not.toBe(PERMISSIONS.PAYMENT_PROCESS);
  });

  it('grants admin every permission, including connected-account management', () => {
    Object.values(PERMISSIONS).forEach((name) => {
      expect(ROLE_PERMISSIONS.admin).toContain(name);
    });
  });
});
