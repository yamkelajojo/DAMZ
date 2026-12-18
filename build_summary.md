# DAMZ Customer App Build Status

## Emulator Status
- **emulator-5554** is running (verified via `adb devices`)
- No DAMZ app currently installed on the emulator

## Build Configuration Fixes Applied

### 1. Android Gradle Plugin (AGP 8.x) + libsignal-android desugaring
- **File**: `apps/customer/android/app/build.gradle`
- Moved `coreLibraryDesugaringEnabled true` inside `compileOptions` block
- Added `compileOptions { sourceCompatibility JavaVersion.VERSION_1_8; targetCompatibility JavaVersion.VERSION_1_8 }`
- Added `coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.0.4")` to dependencies

### 2. minSdkVersion bump
- **File**: `apps/customer/android/app/build.gradle`
- Changed from `rootProject.ext.minSdkVersion` to hardcoded `28`
- Required by `@realreel/photo-attest:0.7.1` library (`c2pa-android:0.0.9`)

### 3. C++ Boost compatibility
- **File**: `node_modules/.bun/react-native-mymonero-core@0.4.0/node_modules/react-native-mymonero-core/android/src/main/cpp/CMakeLists.txt`
- Added `-std=c++14` to `add_compile_options`

### 4. Packaging options for JNA duplicates
- **File**: `apps/customer/android/app/build.gradle`
- Added `pickFirst 'com/sun/jna/**'`, `pickFirst 'jna/**'` to packagingOptions

## What the app currently does

The Customer app's HomeScreen renders a simple placeholder:
```
DAMZ Customer
Scaffold only — no product screens have been built yet.
```

The app doesn't actually use most of the native dependencies at runtime (`react-native-mymonero-core`, `react-native-libsignal-client`, etc.) — they exist in the dependency tree but the UI scaffold doesn't reference them.

## Remaining build blockers

1. **`react-native-libsignal-client` Kotlin compilation error** — The module was compiled with an older Kotlin version and fails with Kotlin 2.1.20. This module isn't used by the customer app's current UI.

2. **Duplicate JNA/Classes issues** — Transitive JNA 5.17.0 dependencies from `react-native-libsignal-client` conflict with other modules. The `pickFirst` packaging options help but the `checkDebugDuplicateClasses` task runs before packaging.

3. **Metro bundler port conflict** — Port 8081 was in use from a previous session; needs a free port for `expo start`.

## Quickest path to seeing the app run

Given the native build complexities, the most practical approaches are:

### Option A: Start Metro and connect emulator
```
# From apps/customer directory
bun run start
# Then on the emulator/expo app, connect to the Metro server
```

### Option B: Remove libsignal-client from customer app dependencies
Since the customer app's HomeScreen doesn't use Signal Protocol or Monero wallet features, removing `react-native-libsignal-client` from the customer app's `package.json` would eliminate the Kotlin compilation failure and JNA conflicts.

### Option C: Use Expo Go development build
If the native modules' requirements can be satisfied, an Expo Go build could be used, but the SQLCipher/Tor/native wallet libraries require a development client build.

## Files modified

- `apps/customer/android/app/build.gradle` — 4 fixes (desugaring, minSdk, packagingOptions)
- `node_modules/.bun/react-native-mymonero-core@0.4.0/node_modules/react-native-mymonero-core/android/src/main/cpp/CMakeLists.txt` — C++14 standard
- `node_modules/.bun/react-native-libsignal-client@0.1.44+73178e8f73863800/node_modules/react-native-libsignal-client/android/build.gradle` — temporarily modified (kotlin-stdlib addition, then reverted)