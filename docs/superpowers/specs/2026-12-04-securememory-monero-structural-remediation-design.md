# DAMZ — SecureMemory / Monero Structural Remediation Design

**Date**: 2026-12-04
**Status**: Awaiting approval
**Owner**: Admin/Developer
**Scope**: Code structure + build integrity only. No emulators, no device runs.

---

## Intent & why

The previous agent left the SecureMemory / Monero wallet layer in a state that
**does not compile** (runner) and **cannot perform real crypto** (both platforms),
while *reporting* the Monero integration as done. The root cause is an
architectural contradiction the agent noticed but proceeded past:

> `react-native-mymonero-core` is a **JavaScript bridge**. Every method
> (`generateWallet`, `seedAndKeysFromMnemonic`, `createTransaction`, …) returns
> wallet secrets (mnemonic, spend/view keys, seed) as **JavaScript strings**.

ADR-0028 forbids any wallet secret from ever becoming a JavaScript value. Calling
the mymonero bridge from *inside* native SecureMemory does not escape that
boundary — it pushes secrets through JSON across the RN bridge into JS memory.

This design keeps ADR-0028 strict (Option 1, user-approved) and makes the code
**honest and compilable**, with the real native C++ binding left as a clean,
explicit seam — not a silent stub that pretends to work.

## Goals

1. Both `apps/customer` and `apps/runner` Android trees compile in principle
   (package/import consistency, manifest, gradle wiring).
2. The ADR-0028 boundary is preserved and *reflected in code comments and types*:
   no code path claims to do real Monero crypto through the JS bridge.
3. The native C++ binding seam is explicit and documented (what to link, where),
   replacing misleading "real implementation" stubs that actually throw.
4. Config plugin (`withSecureMemory.ts`) and `app.json` paths are corrected so
   `expo prebuild` would wire the module correctly.
5. No test is weakened; tests that assert the native-only boundary stay green.

## Non-goals (this pass)

- No real Monero C++ library is compiled or linked. That is a separate,
  device/toolchain-gated effort.
- No emulator runs, no `expo prebuild` execution, no Gradle build execution.
- No change to DB schema, the 19-table inventory, or any ADR-approved decision.
- No relaxation of ADR-0028. (Option 2/3 were rejected by the user.)

## Anti-goals (what would make this a failure)

- Claiming Monero wallet crypto "works" when it is still a native stub.
- Routing secrets through `react-native-mymonero-core` to make a demo pass.
- Silencing a type error to force a green check while the boundary is broken.
- Inventing a 20th client table or touching the Admin schema.

## Approaches considered

### A. Keep ADR-0028 strict; fix structure; explicit native-binding seam (chosen)
Native SecureMemory stays the only place secrets live. The mymonero JS bridge is
documented as **unusable for the secret path**. `MoneroCryptoReal` becomes an
honest, documented "not linked" seam that throws a *clear* error, and a short
`docs/adr/0028` note + code comment explains the correct native path (compile
monero-core / MyMoneroCore C++ directly into SecureMemory, no JS in the loop).
- Trades: most work, no working wallet crypto this pass.
- Fits: the user's Option-1 choice and the existing threat model.

### B. Use mymonero bridge in JS; amend ADR-0028 (rejected)
Fast to a running app, but materially weakens security and contradicts the
threat model. User rejected.

### C. Hybrid: native storage + JS derivation (rejected)
Still bends ADR-0028 (secrets transiently in JS). User rejected.

**Chosen: A.**

## The how (decided)

### 1. Runner package/import fix (compile break)
- Runner `SecureMemoryPackage.kt` / `SecureMemoryModule.kt` declare
  `package com.damz.runner.securememory`.
- `apps/runner/.../MainApplication.kt` imports `com.damz.securememory.SecureMemoryPackage`
  and calls `add(com.damz.securememory.SecureMemoryPackage())`.
- **Fix**: make the import and call match the declared package
  (`com.damz.runner.securememory.SecureMemoryPackage`). Keep the directory
  `com/damz/runner/securememory/` consistent with the declaration.

### 2. Customer package/directory consistency (latent inconsistency)
- Customer files live at `com/damz/customer/securememory/` but declare
  `package com.damz.securememory`. Kotlin resolves by declaration, so it
  compiles, but the directory lies.
- **Fix (low-risk)**: align the directory to the declaration by moving the two
  files to `com/damz/securememory/`, OR align declaration to directory. Chosen:
  move files to `com/damz/securememory/` so both apps share one package name and
  the config plugin constant (`com.damz.securememory.SecureMemoryPackage`) is
  correct for customer. Runner stays on its own `com.damz.runner.securememory`
  because its `MainApplication` and `namespace` are `com.damz.runner`.
  - The config plugin must therefore be told which package to inject per app.

### 3. Config plugin correctness
- `withSecureMemory.ts` hardcodes `com.damz.securememory.SecureMemoryPackage`.
  That is right for customer, wrong for runner.
- **Fix**: make the injected package name configurable (derive from the app's
  `namespace`/`applicationId` or an explicit plugin argument), and fix the iOS
  pod path (`SECURE_MEMORY_IOS_DIR`) to a correct relative path.
- Fix `apps/runner/app.json` plugin path from
  `./packages/core/plugins/...` to `../../packages/core/plugins/...`.

### 4. Honest native-binding seam (no fake "real" impl)
- Replace `MoneroCryptoReal` bodies that *look* implemented but throw generic
  errors with a single, clearly documented seam:
  - A `MoneroLibraryNotLinkedError` (typed) with a message naming the exact
    remedy (link MyMoneroCore C++ into SecureMemory; do **not** call the JS
    bridge for secrets).
  - A short header comment block in both Swift and Kotlin stating the ADR-0028
    reason the JS bridge is excluded from the secret path.
- `MoneroCryptoPlaceholder` remains for compile-time/test use, clearly named and
  documented as non-functional test scaffolding.
- No change to `MoneroWallet.ts` / `SecureMemoryNativeSpec.ts` public API — they
  already encode the boundary correctly.

### 5. Verification (no emulators)
- `bun run typecheck` (turbo) for `packages/core`, `packages/db`, `packages/types`,
  and both apps — report pass/fail honestly.
- `bun test` for `packages/core` wallet-security test must stay green (it asserts
  no `seed` crosses to JS).
- Static grep checks: no `react-native-mymonero-core` import in the secret path;
  runner import matches declaration.
- Explicitly **not** run: Gradle assemble, `expo prebuild`, any emulator.

## What's left to the builder

- Exact choice of directory move vs declaration change for customer (I'll do the
  move; flagged as my call).
- Whether to also add a tiny `MoneroCryptoSeam.md` doc under `packages/core` —
  I'll add a short one; flagged as my call.
- Any test additions are optional and must not weaken existing boundary tests.

## Open question for the user

None blocking. The one decision (Option 1 vs 2/3) is already made. I'll proceed
to `writing-plans` after approval.