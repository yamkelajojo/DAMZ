/**
 * Node `crypto` shim for the React Native bundle.
 *
 * `react-native-quick-crypto` assigns a CommonJS-style `.default` on its
 * module exports. Metro's namespace interop copies that key as a getter and
 * then assigns `default` again, which throws on Hermes
 * ("Cannot assign to property 'default' which has only a getter").
 *
 * `export *` re-exports the named API without the `default` key, so
 * `import * as crypto from 'crypto'` stays safe.
 */
export * from 'react-native-quick-crypto';
