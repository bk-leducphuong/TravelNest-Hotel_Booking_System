module.exports = {
  testEnvironment: 'node',
  coverageDirectory: 'coverage',
  collectCoverageFrom: [
    'shared/**/*.js',
    'platform/auth/**/*.js',
    'platform/http/{client-ip,*.middleware}.js',
    'platform/logging/redact.js',
    'platform/storage/objects.js',
    'modules/media/image-auth.middleware.js',
    '!**/node_modules/**',
    '!**/seeders/**',
    '!**/migrations/**',
    '!**/index.js',
  ],
  coverageThreshold: {
    global: {
      statements: 80,
      branches: 75,
      functions: 80,
      lines: 80,
    },
  },
  testMatch: ['**/__tests__/unit/**/*.test.js'],

  // ignore patterns
  testPathIgnorePatterns: ['/node_modules/', '/coverage/', '.babelrc.test.js'],

  // setup files
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup.js'],

  moduleNameMapper: {
    '^@modules(.*)$': '<rootDir>/modules$1',
    '^@platform(.*)$': '<rootDir>/platform$1',
    '^@routes(.*)$': '<rootDir>/routes$1',
    '^@shared(.*)$': '<rootDir>/shared$1',
  },

  // timeout
  testTimeout: 10000,

  // verbose output
  verbose: true,

  // clear mocks between tests
  clearMocks: true,
  resetMocks: true,
  restoreMocks: true,

  // coverage
  coveragePathIgnorePatterns: ['/node_modules/', '/coverage/', '/__tests__/'],
  transformIgnorePatterns: ['node_modules/(?!(@faker-js)/)'],
  transform: {
    '^.+\\.js$': ['babel-jest', { configFile: './.babelrc.test.js' }],
  },
};
