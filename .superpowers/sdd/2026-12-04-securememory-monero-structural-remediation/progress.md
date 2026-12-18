# SDD ledger — plan: docs/superpowers/plans/2026-12-04-securememory-monero-structural-remediation.md

Resumed after compaction. Spec authority: docs/superpowers/specs/2026-12-04-securememory-monero-structural-remediation-design.md
ADR-0028 strict; canonical tree packages/core/native/secure-memory; no prebuild/emulator/gradle; don't touch unrelated uncommitted work.

Pre-flight shared interfaces:
- Task1 produces com.damz.runner.securememory.SecureMemoryPackage; Task3 plugin injects same. Consistent on disk.
- Task2 produces canonical + customer com.damz.securememory; Task3 default injects com.damz.securememory.SecureMemoryPackage for customer. Consistent.
- Canonical tracked tree + app copies both must declare correct packages; Task4 spans all 5 MoneroCryptoReal files. Consistent.

Task 1: complete — runner MainApplication add(com.damz.runner.securememory.SecureMemoryPackage()); consistency script added; canonical native tree tracked. (committed)
Task 2: complete — canonical + customer app-copy SecureMemoryModule.kt -> package com.damz.securememory. (on disk; not yet committed)
Task 3: in progress — withSecureMemory.ts rewritten (per-app package, SECURE_MEMORY_IOS_DIR=../../../packages/core/native/secure-memory/ios, resolvePackageName reads config.android.package + secureMemoryPackage arg); need app.json path fix + runner secureMemoryPackage arg.

Task 3: complete — withSecureMemory per-app package + pod/plugin paths; app.json path fixes; runner secureMemoryPackage; consistency checks green. (committed b86f9e9)
Task 4: complete — Kotlin MoneroCryptoReal -> typed MoneroLibraryNotLinkedError; Swift -> moneroLibraryNotLinked; removed callMyMonero/MyMoneroCore/react-native-mymonero-core/mymonero; MoneroCryptoPlaceholder kept (non-functional); public MoneroWallet unchanged. (committed)
Task 4 Ruling: Kotlin MoneroLibraryNotLinkedError : Exception replaces UnsupportedOperationException — typed honest seam + ADR-0028; all callers catch generic Exception; cost if wrong: a caller catching UnsupportedOperationException specifically wouldn't catch (none found in these files).
Task 4 Ruling: removed callMyMonero + MyMoneroCore + react-native-mymonero-core from secret path — mymonero JS bridge returns secrets as JS strings, incompatible with ADR-0028; cost if wrong: none, methods already threw not-linked.
Task 4 Ruling: mymonero check strengthened to /mymonero/i on secret files — honest guarantee; cost if wrong: none.
Task 5: complete — runner iOS SecureMemory seam authored (@objc(SecureMemory), moneroLibraryNotLinked); force-added apps/runner/ios/SecureMemory despite apps/runner gitignore /ios. (committed)
Task 5 Ruling: force-add runner iOS despite gitignore — user choice 2B; canonical packages/core/native is also tracked + plugin injects canonical pod; cost if wrong: duplicate with generated tree, still consistent.
Task 6 Ruling: verification uses Jest (packages/core test=jest), not `bun test` — bun native runner can't parse react-native .js.flow `import typeof`. cost if wrong: none.
Task 6 Ruling: `CryptoKey` typecheck errors in packages/core/src/payments/PaymentNotificationCrypto.ts are PRE-EXISTING + unrelated; not caused by these changes; not silenced. cost if wrong: none to this work.
Task 6 Ruling: @damz/secure-memory has no typecheck script/tsconfig; typechecked TS plugin withSecureMemory.ts produces no error. cost if wrong: native Kotlin/Swift not compiler-verified here (no gradle/prebuild per scope).
Task 6: consistency green; wallet-security 9/9; full @damz/core jest 82/82; typecheck passes all packages EXCEPT pre-existing @damz/core CryptoKey. No emulator/gradle/prebuild run.
Final review: self-review (inline execution; user chose not subagent-driven).
