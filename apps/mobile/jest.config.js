// IDX-674: unit tests for the native app (jest-expo, iOS preset). Workspace packages resolve to their TypeScript sources.
module.exports = {
  preset: 'jest-expo/ios',
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
  // ticket 1919: as for the other packages (scripts/test/max-workers.mjs): a few workers locally.
  ...(process.env.CI ? {} : { maxWorkers: 4 }),
  moduleNameMapper: {
    '^@idx/protocol/(.*)$': '<rootDir>/../../packages/protocol/src/$1',
    '^@idx/phone-core$': '<rootDir>/../../packages/phone-core/src/index.ts',
    '^@idx/tokens$': '<rootDir>/../../packages/tokens/src/index.ts',
    // IDX-1347: the sealed home Wi-Fi path and the step-up (TypeScript sources, as for the other workspace packages).
    '^@idx/phone-relay/link$': '<rootDir>/../../packages/phone-relay/src/link-client.ts',
    // IDX-1356: the find pairing (one tap on the phone, one click on the Mac).
    '^@idx/phone-relay/find$': '<rootDir>/../../packages/phone-relay/src/find-client.ts',
    '^@idx/phone-relay/phone$': '<rootDir>/../../packages/phone-relay/src/phone-client.ts',
    '^@idx/phone-relay/client$': '<rootDir>/../../packages/phone-relay/src/client.ts',
    '^@idx/link$': '<rootDir>/../../packages/link/src/index.ts',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  setupFiles: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm|((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|react-native-safe-area-context|react-native-screens|@react-navigation|zustand|@noble))'],
};
