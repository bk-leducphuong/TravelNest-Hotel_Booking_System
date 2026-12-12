const { assertE2EEnvironment } = require('../e2e/helpers');

const settings = {
  E2E_BASE_URL: 'http://localhost:3000/api/v1',
  E2E_KEYCLOAK_URL: 'http://localhost:8080',
  E2E_KEYCLOAK_REALM: 'travelnest',
  E2E_KEYCLOAK_CLIENT: 'travelnest-web',
  E2E_USERNAME: 'guest-a@example.test',
  E2E_PASSWORD: 'test-password-a',
  E2E_USERNAME_B: 'guest-b@example.test',
  E2E_PASSWORD_B: 'test-password-b',
};

it('accepts complete live-stack configuration', () => {
  expect(() => assertE2EEnvironment(settings)).not.toThrow();
});

it('reports missing setting names without exposing configured passwords', () => {
  const incomplete = { ...settings, E2E_KEYCLOAK_URL: '', E2E_KEYCLOAK_REALM: ' ' };
  expect(() => assertE2EEnvironment(incomplete)).toThrow(
    'Live E2E configuration is missing: E2E_KEYCLOAK_URL, E2E_KEYCLOAK_REALM'
  );
  try {
    assertE2EEnvironment(incomplete);
  } catch (error) {
    expect(error.message).not.toContain(settings.E2E_PASSWORD);
    expect(error.message).toContain('test:integration');
  }
});

it.each([
  ['E2E_BASE_URL', '/api/v1'],
  ['E2E_BASE_URL', 'ftp://localhost/api/v1'],
  ['E2E_KEYCLOAK_URL', 'localhost:8080'],
  ['E2E_KEYCLOAK_URL', 'file:///keycloak'],
])('rejects invalid %s before making HTTP requests', (name, value) => {
  expect(() => assertE2EEnvironment({ ...settings, [name]: value })).toThrow(
    `${name} must be an absolute HTTP(S) URL`
  );
});
