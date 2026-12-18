# SecureMemory / Monero Structural Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the SecureMemory/Monero layer compile-consistent and honest about the ADR-0028 boundary, with the real native C++ binding left as an explicit, typed seam — no emulators, no device runs.

**Architecture:** `packages/core/native/secure-memory` is the canonical native module tree (Android `com.damz.securememory`, iOS pod). App-level copies under `apps/*/android` and `apps/customer/ios` are treated as prebuild-generated duplicates and are NOT edited except where an app's `MainApplication.kt` import must match its own namespace. The mymonero JS bridge is documented as excluded from the secret path; `MoneroCryptoReal` becomes a typed "library not linked" seam across all copies.

**Tech Stack:** React Native 0.86 / Expo 57, Kotlin, Swift, Turbo + Bun workspaces, Jest.

**Spec:** `docs/superpowers/specs/2026-12-04-securememory-monero-structural-remediation-design.md`

## Global Constraints

- ADR-0028 stays strict: no wallet secret (mnemonic, spend/view key, seed, PIN) ever becomes a JS value. Do not import `react-native-mymonero-core` in any secret path.
- Do not run Gradle, `expo prebuild`, or any emulator. Verification is `typecheck` + `jest` + static grep only.
- Do not modify the DB schema, the 19-table inventory, the Admin schema, or any ADR-approved decision.
- Do not weaken any existing test, especially `packages/core/src/__tests__/MoneroWallet.security.test.ts`.
- Canonical native tree: `packages/core/native/secure-memory/`. App copies are generated; edit them only for the `MainApplication.kt` import/namespace fix.
- Runner iOS is Android + a new Swift seam authored this pass (user choice 2B).

## Review Focus

- **Runner `MainApplication` import vs declaration mismatch** — a fresh checkout must have `import com.damz.runner.securememory.SecureMemoryPackage` matching the declared package; test: grep assertion in Task 1.
- **Customer two-file package split** — both customer files must declare the same package and resolve `SecureMemoryModule`; test: grep assertion in Task 2.
- **Wrong plugin path in both app.json files** — `./packages/...` breaks `expo prebuild` resolution; test: grep assertion in Task 3.
- **iOS pod relative path** — must be `../../../packages/core/native/secure-memory/ios` from `apps/<app>/ios`; test: grep assertion in Task 3.
- **Secret path must not touch mymonero** — no `react-native-mymonero-core` import in Swift/Kotlin secret files; test: grep assertion in Task 4.

---

### Task 1: Fix runner Android package/import consistency

**Files:**
- Modify: `apps/runner/android/app/src/main/java/com/damz/runner/MainApplication.kt:24`
- Modify (generated copy, only if present and inconsistent): `apps/runner/android/app/src/main/java/com/damz/runner/securememory/SecureMemoryPackage.kt:1`

**Interfaces:**
- Consumes: declared package `com.damz.runner.securememory` (from `SecureMemoryPackage.kt`).
- Produces: `MainApplication.kt` references `com.damz.runner.securememory.SecureMemoryPackage` in both import and `add(...)`.

- [ ] **Step 1: Write the failing check**

Create `scripts/check-securememory-consistency.mjs` that asserts the runner `MainApplication.kt` contains `com.damz.runner.securememory.SecureMemoryPackage` and does NOT contain `com.damz.securememory.SecureMemoryPackage`.

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: FAIL (current file imports `com.damz.securememory.SecureMemoryPackage`).

- [ ] **Step 3: Fix the import and call**

In `MainApplication.kt`, change the import to `import com.damz.runner.securememory.SecureMemoryPackage` and the call to `add(com.damz.runner.securememory.SecureMemoryPackage())`.

- [ ] **Step 4: Run the check to verify it passes**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/runner/android/app/src/main/java/com/damz/runner/MainApplication.kt scripts/check-securememory-consistency.mjs
git commit -m "fix(runner): match SecureMemoryPackage import to declared package"
```

### Task 2: Fix customer Android two-file package split

**Files:**
- Modify: `apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryPackage.kt:1`
- Modify: `apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryModule.kt:1`
- (Canonical source already correct at `packages/core/native/secure-memory/android/...` — no change.)

**Interfaces:**
- Consumes: `MainApplication.kt:17` imports `com.damz.securememory.SecureMemoryPackage`.
- Produces: both customer files declare `package com.damz.securememory`; `SecureMemoryPackage` resolves `SecureMemoryModule` (same package, no import needed).

- [ ] **Step 1: Write the failing check**

Extend `scripts/check-securememory-consistency.mjs` to assert both customer files' first line is `package com.damz.securememory`.

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: FAIL (`SecureMemoryModule.kt` declares `com.damz.customer.securememory`).

- [ ] **Step 3: Align both declarations**

Set both files' first line to `package com.damz.securememory`.

- [ ] **Step 4: Run the check to verify it passes**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryPackage.kt apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryModule.kt scripts/check-securememory-consistency.mjs
git commit -m "fix(customer): align SecureMemory package declarations"
```

### Task 3: Fix config plugin package injection, iOS pod path, and app.json plugin paths

**Files:**
- Modify: `packages/core/plugins/secure-memory/withSecureMemory.ts:12` (package constant + iOS dir)
- Modify: `apps/customer/app.json:45`
- Modify: `apps/runner/app.json:40`

**Interfaces:**
- Consumes: app `namespace` (`com.damz.customer` / `com.damz.runner`).
- Produces: plugin injects `com.damz.<app>.securememory.SecureMemoryPackage` for customer and `com.damz.runner.securememory.SecureMemoryPackage` for runner; iOS pod path `../../../packages/core/native/secure-memory/ios`; both app.json use `../../packages/core/plugins/secure-memory/withSecureMemory.ts`.

- [ ] **Step 1: Write the failing check**

Extend the consistency script to assert: both app.json plugin paths equal `../../packages/core/plugins/secure-memory/withSecureMemory.ts`; plugin source contains `../../../packages/core/native/secure-memory/ios`; plugin no longer hardcodes a single `com.damz.securememory.SecureMemoryPackage` for all apps (must derive per app).

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement per-app package + path fixes**

Make `SECURE_MEMORY_PACKAGE` a function of the app config (derive from `config.modRequest` / app.json `namespace`), set `SECURE_MEMORY_IOS_DIR = '../../../packages/core/native/secure-memory/ios'`, and fix both app.json plugin paths.

- [ ] **Step 4: Run the check to verify it passes**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/plugins/secure-memory/withSecureMemory.ts apps/customer/app.json apps/runner/app.json scripts/check-securememory-consistency.mjs
git commit -m "fix(plugin): per-app package injection and correct pod/plugin paths"
```

### Task 4: Replace misleading Monero "real" stubs with a typed not-linked seam (canonical + all copies)

**Files:**
- Modify: `packages/core/native/secure-memory/android/src/main/java/com/damz/securememory/SecureMemoryModule.kt`
- Modify: `packages/core/native/secure-memory/ios/SecureMemory.swift`
- Modify (generated copies that contain `MoneroCryptoReal`): `apps/customer/android/.../securememory/SecureMemoryModule.kt`, `apps/runner/android/.../securememory/SecureMemoryModule.kt`, `apps/customer/ios/SecureMemory/SecureMemory.swift`

**Interfaces:**
- Consumes: private `MoneroCrypto` interface (unchanged public `MoneroWallet.ts` API).
- Produces: a typed `MoneroLibraryNotLinkedError` (Kotlin) / `SecureMemoryError.moneroLibraryNotLinked` (Swift, already present) thrown by every `MoneroCryptoReal` method, with a header comment stating the mymonero JS bridge is excluded from the secret path per ADR-0028. `MoneroCryptoPlaceholder` retained, clearly documented as non-functional test scaffolding.

- [ ] **Step 1: Write the failing check**

Extend the consistency script to assert no `react-native-mymonero-core` import appears in any SecureMemory secret file, and that each `MoneroCryptoReal` method body throws the typed not-linked error (grep for the error type name in each file).

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: FAIL (current bodies throw generic errors / comments reference the JS bridge as the engine).

- [ ] **Step 3: Implement the seam in all five files**

In each file: add the typed error, replace every `MoneroCryptoReal` method body to `throw` it, and add the header comment block. Do not change `MoneroCryptoPlaceholder` behavior beyond a clarifying doc line.

- [ ] **Step 4: Run the check to verify it passes**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/native/secure-memory apps/customer/android apps/runner/android apps/customer/ios scripts/check-securememory-consistency.mjs
git commit -m "refactor(secure-memory): typed not-linked seam; exclude JS bridge from secret path"
```

### Task 5: Author runner iOS Swift SecureMemory seam (user choice 2B)

**Files:**
- Create: `apps/runner/ios/SecureMemory/SecureMemory.swift`
- Create: `apps/runner/ios/SecureMemory/SecureMemory.podspec`
- Create: `apps/runner/ios/SecureMemory/SecureMemory-Bridging-Header.h`
- Create: `apps/runner/ios/SecureMemory/module.modulemap`

**Interfaces:**
- Consumes: canonical `packages/core/native/secure-memory/ios/SecureMemory.swift` as the template.
- Produces: a runner-specific Swift seam with the same typed `moneroLibraryNotLinked` behavior; `@objc(SecureMemory)` class name unchanged so JS `NativeModules.SecureMemory` resolves.

- [ ] **Step 1: Write the failing check**

Extend the consistency script to assert the four runner iOS files exist and that `SecureMemory.swift` contains `SecureMemoryError.moneroLibraryNotLinked` and no mymonero import.

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: FAIL (files absent).

- [ ] **Step 3: Create the four runner iOS files**

Copy the canonical Swift/podspec/bridging/modulemap, adjust any runner-specific identifiers, keep `@objc(SecureMemory)` and the typed seam.

- [ ] **Step 4: Run the check to verify it passes**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/runner/ios/SecureMemory scripts/check-securememory-consistency.mjs
git commit -m "feat(runner): add iOS SecureMemory Swift seam"
```

### Task 6: Typecheck + wallet-security test + full consistency run

**Files:**
- Run only; no edits expected.

**Interfaces:**
- Consumes: all prior tasks.
- Produces: honest pass/fail report.

- [ ] **Step 1: Run typecheck**

Run: `bun run typecheck`
Expected: report results; pre-existing unrelated diagnostics may remain — record them, do not silence.

- [ ] **Step 2: Run the wallet-security test**

Run: `cd packages/core && bun test src/__tests__/MoneroWallet.security.test.ts`
Expected: PASS (no `seed` crosses to JS).

- [ ] **Step 3: Run the consistency script**

Run: `node scripts/check-securememory-consistency.mjs`
Expected: PASS.

- [ ] **Step 4: Commit any script additions**

```bash
git add -A
git commit -m "test(secure-memory): consistency checks green; typecheck reported"
```