const {
  authenticate,
  optionalAuthenticate,
  requirePermission,
  requireEntityInHotel,
  authenticateRequest,
} = require('@platform/auth/auth.middleware');

jest.mock('@modules/identity', () => ({
  identity: { resolveAuthenticatedUser: jest.fn() },
  keycloak: { getUserInfo: jest.fn() },
}));

jest.mock('@platform/auth/jwt', () => ({
  verifyJwt: jest.fn(),
}));

jest.mock('@platform/logging', () => ({
  warn: jest.fn(),
  error: jest.fn(),
}));

const {
  identity: identityService,
  keycloak: keycloakUserInfoService,
} = require('@modules/identity');
const { verifyJwt } = require('@platform/auth/jwt');
const ApiError = require('@shared/ApiError');

describe('Auth Middleware', () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    jest.clearAllMocks();
    req = global.testUtils.mockRequest();
    res = global.testUtils.mockResponse();
    next = global.testUtils.mockNext();
  });

  describe('authenticateRequest', () => {
    it('resolves the bearer token into req.auth and req.user', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      const verifiedToken = {
        subject: 'kc-user-1',
        email: 'user@example.com',
        roles: ['user'],
        payload: { sub: 'kc-user-1' },
      };
      const resolvedUser = { id: 'local-user-1', status: 'active' };

      verifyJwt.mockReturnValue(verifiedToken);
      identityService.resolveAuthenticatedUser.mockResolvedValue(resolvedUser);

      await authenticateRequest(req);

      expect(verifyJwt).toHaveBeenCalledWith('signed.jwt.token');
      expect(identityService.resolveAuthenticatedUser).toHaveBeenCalledWith(verifiedToken);
      expect(req.auth).toEqual({
        provider: 'keycloak',
        subject: 'kc-user-1',
        email: 'user@example.com',
        roles: ['user'],
        token: { sub: 'kc-user-1' },
      });
      expect(req.user).toBe(resolvedUser);
    });

    it('falls back to Keycloak userinfo when the access token is missing subject and email', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      const verifiedToken = {
        subject: null,
        email: null,
        roles: ['user'],
        payload: { scope: 'openid profile email' },
      };
      const resolvedUser = { id: 'local-user-1', status: 'active' };

      verifyJwt.mockReturnValue(verifiedToken);
      keycloakUserInfoService.getUserInfo.mockResolvedValue({
        sub: 'kc-user-2',
        email: 'fallback@example.com',
      });
      identityService.resolveAuthenticatedUser.mockResolvedValue(resolvedUser);

      await authenticateRequest(req);

      expect(keycloakUserInfoService.getUserInfo).toHaveBeenCalledWith('signed.jwt.token');
      expect(identityService.resolveAuthenticatedUser).toHaveBeenCalledWith({
        subject: 'kc-user-2',
        email: 'fallback@example.com',
        roles: ['user'],
        payload: {
          scope: 'openid profile email',
          sub: 'kc-user-2',
          email: 'fallback@example.com',
        },
      });
      expect(req.auth).toEqual({
        provider: 'keycloak',
        subject: 'kc-user-2',
        email: 'fallback@example.com',
        roles: ['user'],
        token: {
          scope: 'openid profile email',
          sub: 'kc-user-2',
          email: 'fallback@example.com',
        },
      });
      expect(req.user).toBe(resolvedUser);
    });

    it('normalizes invalid JWT errors into INVALID_TOKEN api errors', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      verifyJwt.mockImplementation(() => {
        throw new Error('jwt malformed');
      });

      await expect(authenticateRequest(req)).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_TOKEN',
        message: 'jwt malformed',
      });
    });
  });

  describe('authenticate', () => {
    it('returns 401 when no bearer token is present', async () => {
      req.get = jest.fn(() => undefined);

      await authenticate(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: 'Authentication required.',
        error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required.' },
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next when authentication succeeds', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      verifyJwt.mockReturnValue({
        subject: 'kc-user-1',
        email: 'user@example.com',
        roles: ['user'],
        payload: { sub: 'kc-user-1' },
      });
      identityService.resolveAuthenticatedUser.mockResolvedValue({ id: 'local-user-1' });

      await authenticate(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe('optionalAuthenticate', () => {
    it('skips authentication when no bearer token is present', async () => {
      req.get = jest.fn(() => undefined);

      await optionalAuthenticate(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(verifyJwt).not.toHaveBeenCalled();
    });

    it('swallows invalid-token failures and continues anonymously', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      verifyJwt.mockImplementation(() => {
        throw new ApiError(401, 'INVALID_TOKEN', 'jwt malformed');
      });

      await optionalAuthenticate(req, res, next);

      expect(next).toHaveBeenCalledWith();
    });

    it('surfaces provisioning failures when a valid bearer token is present', async () => {
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'authorization' ? 'Bearer signed.jwt.token' : undefined
      );

      verifyJwt.mockReturnValue({
        subject: 'kc-user-1',
        email: 'user@example.com',
        roles: ['user'],
        payload: { sub: 'kc-user-1', email_verified: false },
      });
      identityService.resolveAuthenticatedUser.mockRejectedValue(
        new ApiError(
          403,
          'EMAIL_VERIFICATION_REQUIRED',
          'Verify your email address in Keycloak before accessing Trestay.'
        )
      );

      await optionalAuthenticate(req, res, next);

      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 403,
          code: 'EMAIL_VERIFICATION_REQUIRED',
        })
      );
    });
  });

  describe('requirePermission', () => {
    it('allows admin tokens through even without explicit permission joins', async () => {
      req.user = {
        roles: [],
        hotel_roles: [],
      };
      req.auth = { roles: ['admin'] };

      const middleware = requirePermission('hotel.read');
      await middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });

    it('denies unauthenticated access', async () => {
      const middleware = requirePermission('hotel.read');
      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: 'Authentication required.',
        error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required.' },
      });
    });

    it('enforces hotel context access from local hotel memberships', async () => {
      req.user = {
        roles: [],
        hotel_roles: [
          {
            hotel_id: 'hotel-1',
            role_id: 'role-1',
            role: { name: 'owner' },
            is_primary_owner: true,
          },
        ],
      };
      req.auth = { roles: ['user'] };
      req.params = { hotelId: 'hotel-1' };

      const middleware = requirePermission('hotel.manage_staff', {
        requireHotelContext: true,
      });

      await middleware(req, res, next);

      expect(req.hotelContext).toEqual({
        hotelId: 'hotel-1',
        role: 'owner',
        roleId: 'role-1',
        isPrimaryOwner: true,
        isPlatformAdmin: false,
      });
      expect(next).toHaveBeenCalled();
    });

    it('grants a hotel member a permission from their hotel role', async () => {
      req.user = {
        roles: [{ role: { name: 'user', permissions: [{ name: 'booking.read' }] } }],
        hotel_roles: [
          {
            hotel_id: 'hotel-1',
            role_id: 'role-manager',
            role: {
              name: 'manager',
              permissions: [{ name: 'room.manage_inventory' }],
            },
            is_primary_owner: false,
          },
        ],
      };
      req.auth = { roles: ['user'] };
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'x-hotel-id' ? 'hotel-1' : undefined
      );

      const middleware = requirePermission('room.manage_inventory', {
        requireHotelContext: true,
      });
      await middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.hotelContext).toMatchObject({ hotelId: 'hotel-1', role: 'manager' });
    });

    it('denies a non-member even when they hold a global permission', async () => {
      req.user = {
        roles: [{ role: { name: 'user', permissions: [{ name: 'booking.read' }] } }],
        hotel_roles: [],
      };
      req.auth = { roles: ['user'] };
      req.params = { hotelId: 'hotel-other' };

      const middleware = requirePermission('booking.read', { requireHotelContext: true });
      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('allows platform support staff to act without a hotel membership', async () => {
      req.user = {
        roles: [{ role: { name: 'support_agent', permissions: [{ name: 'review.moderate' }] } }],
        hotel_roles: [],
      };
      req.auth = { roles: ['support_agent'] };
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'x-hotel-id' ? 'hotel-1' : undefined
      );

      const middleware = requirePermission('review.moderate', { requireHotelContext: true });
      await middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.hotelContext).toMatchObject({ hotelId: 'hotel-1', isPlatformAdmin: true });
    });

    it('authorizes against the path hotel, not the X-Hotel-Id header', async () => {
      req.user = {
        roles: [],
        hotel_roles: [
          {
            hotel_id: 'hotel-1',
            role_id: 'role-1',
            role: { name: 'owner' },
            is_primary_owner: true,
          },
        ],
      };
      req.auth = { roles: ['user'] };
      // The caller presents their own hotel in the header but targets another
      // hotel in the path; the path hotel must be the one authorized.
      req.params = { hotelId: 'hotel-other' };
      req.get = jest.fn((header) =>
        header.toLowerCase() === 'x-hotel-id' ? 'hotel-1' : undefined
      );

      const middleware = requirePermission('booking.read', { requireHotelContext: true });
      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireEntityInHotel', () => {
    it('allows when the entity hotel matches the context', async () => {
      req.auth = { roles: ['user'] };
      req.hotelContext = { hotelId: 'hotel-1' };

      const middleware = requireEntityInHotel(async () => 'hotel-1');
      await middleware(req, res, next);

      expect(next).toHaveBeenCalledWith();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('blocks (403) when the entity belongs to another hotel', async () => {
      req.auth = { roles: ['user'] };
      req.hotelContext = { hotelId: 'hotel-1' };

      const middleware = requireEntityInHotel(async () => 'hotel-2');
      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('blocks (403) when there is no hotel context', async () => {
      req.auth = { roles: ['user'] };
      req.user = { hotel_roles: [] };
      req.get = jest.fn(() => undefined);

      const middleware = requireEntityInHotel(async () => 'hotel-1');
      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
    });

    it('bypasses the check for platform staff', async () => {
      req.auth = { roles: ['admin'] };
      const resolver = jest.fn(async () => 'hotel-2');

      const middleware = requireEntityInHotel(resolver);
      await middleware(req, res, next);

      expect(next).toHaveBeenCalledWith();
      expect(resolver).not.toHaveBeenCalled();
    });

    it('forwards resolver errors to next', async () => {
      req.auth = { roles: ['user'] };
      req.hotelContext = { hotelId: 'hotel-1' };
      const error = new Error('boom');

      const middleware = requireEntityInHotel(async () => {
        throw error;
      });
      await middleware(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });
});
