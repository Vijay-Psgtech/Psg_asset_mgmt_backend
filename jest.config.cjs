module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.jest.test.mjs'],
  testTimeout: 30000,
  transform: {},
  clearMocks: true,
  collectCoverageFrom: [
    '<rootDir>/app.js',
    '<rootDir>/controllers/**/*.js',
    '<rootDir>/middleware/**/*.js',
    '<rootDir>/models/**/*.js',
    '<rootDir>/routes/**/*.js',
    '<rootDir>/services/**/*.js',
    '<rootDir>/utils/**/*.js',
  ],
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'lcov', 'json-summary'],
  coverageThreshold: {
    global: {
      branches: 80,
      functions: 80,
      lines: 80,
      statements: 80,
    },
  },
};
