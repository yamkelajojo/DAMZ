import { ConfigPlugin, withAppBuildGradle, withMainApplication, withPodfile, withXcodeProject } from '@expo/config-plugins';

/**
 * Expo Config Plugin for SecureMemory Native Module
 *
 * Adds the SecureMemory native module to both iOS and Android
 * for secure wallet operations with biometric authentication.
 *
 * ADR-0028: all wallet secrets remain in native memory; no secret crosses to JS.
 *
 * Package injection is per-app. The injected `SecureMemoryPackage` class must
 * match the package actually present in the app's generated Android tree:
 *  - customer (namespace `com.damz.customer`): `com.damz.securememory.SecureMemoryPackage`
 *  - runner   (namespace `com.damz.runner`):   `com.damz.runner.securememory.SecureMemoryPackage`
 * Override per app via `["<path>", { "secureMemoryPackage": "..." }]`.
 *
 * Canonical source tree: `packages/core/native/secure-memory`.
 */

export interface WithSecureMemoryOptions {
  /** Fully-qualified `SecureMemoryPackage` class to inject. Defaults per app. */
  secureMemoryPackage?: string;
}

const DEFAULT_SECURE_MEMORY_PACKAGE = 'com.damz.securememory.SecureMemoryPackage';

// iOS: SecureMemory pod source, relative to `apps/<app>/ios` -> repo root.
const SECURE_MEMORY_IOS_DIR = '../../../packages/core/native/secure-memory/ios';

function resolvePackageName(config: any, options?: WithSecureMemoryOptions): string {
  if (options?.secureMemoryPackage) return options.secureMemoryPackage;
  // Derive per-app default from the Android namespace when available.
  const androidPackage: string | undefined = (config as any)?.android?.package;
  if (androidPackage && androidPackage.endsWith('.runner')) {
    return 'com.damz.runner.securememory.SecureMemoryPackage';
  }
  return DEFAULT_SECURE_MEMORY_PACKAGE;
}

// Android: Add package to MainApplication
const withSecureMemoryAndroid: ConfigPlugin<WithSecureMemoryOptions> = (config, options) => {
  return withMainApplication(config, (config) => {
    if (config.modResults.language === 'kotlin') {
      const contents = config.modResults.contents;
      const packageName = resolvePackageName(config, options);

      // Add import
      const importStatement = `import ${packageName};`;
      if (!contents.includes(importStatement)) {
        const importRegex = /(import expo\.modules\.ExpoReactHostFactory;)/;
        config.modResults.contents = contents.replace(
          importRegex,
          `$1\n${importStatement}`
        );
      }

      // Add package to package list
      const shortName = packageName.split('.').pop();
      const packageAddition = `          add(${shortName}())`;
      if (!contents.includes(`add(${shortName}())`)) {
        const packageListRegex = /(PackageList\(this\)\.packages\.apply \{[\s\S]*?)(\s+\}\s*\))/;
        config.modResults.contents = config.modResults.contents.replace(
          packageListRegex,
          `$1\n${packageAddition}$2`
        );
      }
    }
    return config;
  });
};

// Android: Add secure memory module files
const withSecureMemoryAndroidFiles: ConfigPlugin = (config) => {
  return withAppBuildGradle(config, (config) => {
    // The module files need to be copied to the app's source tree.
    // Canonical source: packages/core/native/secure-memory/android.
    // This is handled during prebuild; no Gradle-level change is required.
    return config;
  });
};

// iOS: Add SecureMemory to Podfile
const withSecureMemoryIOS: ConfigPlugin = (config) => {
  return withPodfile(config, (config) => {
    const podfile = config.modResults.contents;

    // Add the SecureMemory pod from local path
    const secureMemoryPod = `  pod 'SecureMemory', :path => '${SECURE_MEMORY_IOS_DIR}'`;

    if (!podfile.includes('SecureMemory')) {
      // Add after the Expo pods
      const targetRegex = /(target '.*' do[\s\S]*?)(\s+end)/;
      config.modResults.contents = podfile.replace(
        targetRegex,
        `$1\n${secureMemoryPod}$2`
      );
    }

    return config;
  });
};

// iOS: Copy SecureMemory Swift files to the project
const withSecureMemoryIOSFiles: ConfigPlugin = (config) => {
  return withXcodeProject(config, (config) => {
    // Add the SecureMemory group and files to the Xcode project.
    // Canonical source: packages/core/native/secure-memory/ios.
    // The actual file copying happens during prebuild; no project edit needed.
    return config;
  });
};

// Main plugin
export const withSecureMemory: ConfigPlugin<WithSecureMemoryOptions> = (config, options) => {
  config = withSecureMemoryAndroid(config, options);
  config = withSecureMemoryAndroidFiles(config);
  config = withSecureMemoryIOS(config);
  config = withSecureMemoryIOSFiles(config);
  return config;
};

export default withSecureMemory;
