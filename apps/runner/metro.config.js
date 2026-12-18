const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);

// Node's `crypto` is provided by react-native-quick-crypto. Import it through
// a shim that drops its CommonJS `default` export: Metro's namespace interop
// throws on Hermes when it has to re-assign `default` over a copied getter.
const nodeCryptoShim = path.resolve(__dirname, 'src/shims/node-crypto.ts');

// Android/Rust build outputs are gigabytes of files that are never part of the
// JS bundle. Keeping them out of Metro's file map avoids exhausting the file
// watcher during the initial crawl (the watcher crashed with a getSha1 race).
const upstreamBlockList = config.resolver.blockList;
const generatedArtifacts = [
  /[\\/]android[\\/](app[\\/])?build[\\/]/,
  /[\\/]android[\\/]\.cxx[\\/]/,
  /[\\/]\.gradle[\\/]/,
  /[\\/]target[\\/]/,
];
config.resolver.blockList = upstreamBlockList
  ? (Array.isArray(upstreamBlockList) ? upstreamBlockList : [upstreamBlockList]).concat(generatedArtifacts)
  : generatedArtifacts;


// Noble Ed25519 imports Node's `crypto` module. Resolve that import to the
// native implementation installed by the Runner's Expo development build.
const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'crypto' || moduleName === 'node:crypto') {
    return context.resolveRequest(context, nodeCryptoShim, platform);
  }
  // Meshkit's default entry pulls in Node-only modules (child_process for the
  // Kubo health check). Its `browser` build is the portable one, so resolve the
  // normal entry and swap the file for the browser variant.
  if (moduleName === '@ipfs-meshkit/meshkit') {
    const resolved = context.resolveRequest(context, moduleName, platform);
    if (resolved.type === 'sourceFile' && resolved.filePath.endsWith('index.js')) {
      return {
        ...resolved,
        filePath: resolved.filePath.replace(/index\.js$/, 'index.browser.js'),
      };
    }
    return resolved;
  }
  return upstreamResolveRequest
    ? upstreamResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

/**
 * `input` is resolved against the project root, so it is written project-relative.
 * NativeWind compiles the Tailwind output per platform and injects it into the
 * bundle; nothing imports the CSS from JavaScript.
 */
module.exports = withNativeWind(config, { input: './global.css' });
