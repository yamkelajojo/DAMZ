import {
  ConfigPlugin,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
  withPodfile,
  withXcodeProject,
} from '@expo/config-plugins';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

/**
 * Expo Config Plugin for SecureMemory Native Module
 *
 * Adds the SecureMemory native module to both iOS and Android.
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

// Relative to the app root (`apps/<app>`).
const SECURE_MEMORY_ANDROID_SOURCE =
  '../../packages/core/native/secure-memory/android/src/main/java/com/damz/securememory';

// iOS: SecureMemory pod source, relative to `apps/<app>/ios` -> repo root.
const SECURE_MEMORY_IOS_DIR = '../../../packages/core/native/secure-memory/ios';

const ANDROID_SOURCE_FILES = ['SecureMemoryModule.kt', 'SecureMemoryPackage.kt'];

function resolvePackageName(config: any, options?: WithSecureMemoryOptions): string {
  if (options?.secureMemoryPackage) return options.secureMemoryPackage;
  const androidPackage: string | undefined = (config as any)?.android?.package;
  if (androidPackage && androidPackage.endsWith('.runner')) {
    return 'com.damz.runner.securememory.SecureMemoryPackage';
  }
  return DEFAULT_SECURE_MEMORY_PACKAGE;
}

// Android: register the package in MainApplication
const withSecureMemoryAndroid: ConfigPlugin<WithSecureMemoryOptions> = (config, options) =>
  withMainApplication(config, (config) => {
    // Expo's mod compiler reports 'kt' | 'java' (older templates said
    // 'kotlin'), so compare against both. The previous check only accepted
    // 'kotlin' and therefore never injected anything.
    const language = String(config.modResults.language);
    if (language === 'kt' || language === 'kotlin') {
      const contents = config.modResults.contents;
      const packageName = resolvePackageName(config, options);

      const importStatement = `import ${packageName};`;
      if (!contents.includes(importStatement)) {
        const importRegex = /(import expo\.modules\.ExpoReactHostFactory;)/;
        config.modResults.contents = contents.replace(
          importRegex,
          `$1\n${importStatement}`,
        );
      }

      const shortName = packageName.split('.').pop();
      if (!config.modResults.contents.includes(`add(${shortName}())`)) {
        const packageListRegex = /(PackageList\(this\)\.packages\.apply \{[\s\S]*?)(\s+\}\s*\))/;
        config.modResults.contents = config.modResults.contents.replace(
          packageListRegex,
          `$1\n          add(${shortName}())$2`,
        );
      }
    }
    return config;
  });

// Android: copy the canonical Kotlin sources into the app tree under the
// app-specific package. Without this, a clean prebuild has the MainApplication
// import but no class to resolve it.
const withSecureMemoryAndroidFiles: ConfigPlugin<WithSecureMemoryOptions> = (config, options) =>
  withDangerousMod(config, [
    'android',
    async (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const packageName = resolvePackageName(config, options);
      const sourceDir = join(projectRoot, SECURE_MEMORY_ANDROID_SOURCE);
      const targetDir = join(
        projectRoot,
        'android/app/src/main/java',
        ...packageName.split('.'),
      );
      mkdirSync(targetDir, { recursive: true });

      for (const file of ANDROID_SOURCE_FILES) {
        const source = readFileSync(join(sourceDir, file), 'utf8');
        const rewritten = source.replace(/^package\s+\S+\s*$/m, `package ${packageName}`);
        writeFileSync(join(targetDir, file), rewritten);
      }

      return config;
    },
  ]);

// iOS: add the SecureMemory pod (its source lives in the canonical tree).
const withSecureMemoryIOS: ConfigPlugin = (config) =>
  withPodfile(config, (config) => {
    const podfile = config.modResults.contents;
    const secureMemoryPod = `  pod 'SecureMemory', :path => '${SECURE_MEMORY_IOS_DIR}'`;

    if (!podfile.includes('SecureMemory')) {
      const targetRegex = /(target '.*' do[\s\S]*?)(\s+end)/;
      config.modResults.contents = podfile.replace(
        targetRegex,
        `$1\n${secureMemoryPod}$2`,
      );
    }

    return config;
  });

// iOS: the pod includes the Swift sources directly; no Xcode file edits needed.
const withSecureMemoryIOSFiles: ConfigPlugin = (config) =>
  withXcodeProject(config, (config) => config);

// Kept for apps that customise Gradle; currently no Gradle change is required.
const withSecureMemoryAppGradle: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (config) => config);

export const withSecureMemory: ConfigPlugin<WithSecureMemoryOptions> = (config, options) => {
  config = withSecureMemoryAndroid(config, options);
  config = withSecureMemoryAndroidFiles(config, options);
  config = withSecureMemoryIOS(config);
  config = withSecureMemoryIOSFiles(config);
  config = withSecureMemoryAppGradle(config);
  return config;
};

export default withSecureMemory;
