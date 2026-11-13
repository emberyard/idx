// IDX-674: unit tests for the native app (jest-expo, iOS preset). Workspace packages resolve to their TypeScript sources.
module.exports = {
  preset: 'jest-expo/ios',
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
  moduleNameMapper: {
    '^@idx/protocol/(.*)$': '<rootDir>/../../packages/protocol/src/$1',
    '^@idx/phone-core$': '<rootDir>/../../packages/phone-core/src/index.ts',
    '^@idx/tokens$': '<rootDir>/../../packages/tokens/src/index.ts',
    '^@idx/link$': '<rootDir>/../../packages/link/src/index.ts',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  setupFiles: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm|@noble|@idx/link|((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|react-native-safe-area-context|react-native-screens|@react-navigation|zustand))'],
};
