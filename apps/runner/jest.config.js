module.exports = {
  preset: 'jest-expo',
  testEnvironment: 'node',
  setupFilesAfterEnv: ['<rootDir>/../../packages/core/jest.setup.js'],
  testMatch: ['<rootDir>/src/**/*.test.ts'],
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.bun|react-native|expo|@expo|@react-native|expo-modules-core|expo-sensors|react-native-reanimated|react-native-gesture-handler|react-native-nitro-tor|react-native-quick-crypto|@ipfs-meshkit|@ajna-inc|@realreel|@did-tools|@digitalbazaar|base58-universal|base64url-universal|crypto-ld|@noble|@stablelib|multiformats|@multiformats)/)',
  ],
  moduleNameMapper: {
    '^expo/src/winter$': '<rootDir>/../../packages/core/jest.expo-winter.stub.js',
    '^react-native$': require.resolve('react-native'),
  },
};
