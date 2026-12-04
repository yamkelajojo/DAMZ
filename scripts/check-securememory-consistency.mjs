#!/usr/bin/env node
/**
 * Static consistency checks for the SecureMemory native module.
 *
 * These do NOT run Gradle, prebuild, or any emulator. They are fast grep-style
 * assertions that catch the structural regressions the previous agent left:
 *  - runner MainApplication import vs declared package mismatch
 *  - customer two-file package split
 *  - wrong config-plugin / app.json paths
 *  - secret path touching the mymonero JS bridge
 *  - missing runner iOS Swift seam
 *
 * ADR-0028: no wallet secret may cross into JavaScript. The mymonero bridge
 * returns secrets as JS strings and is therefore excluded from the secret path.
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const failures = [];
const passes = [];

function read(rel) {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return null;
  return readFileSync(abs, 'utf8');
}

function check(name, cond, detail) {
  if (cond) passes.push(name);
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

// --- Task 1: runner MainApplication import matches declared package ---
{
  const f = read(
    'apps/runner/android/app/src/main/java/com/damz/runner/MainApplication.kt'
  );
  check('runner MainApplication references com.damz.runner.securememory.SecureMemoryPackage',
    !!f && f.includes('com.damz.runner.securememory.SecureMemoryPackage'));
  check('runner MainApplication does NOT reference com.damz.securememory.SecureMemoryPackage',
    !!f && !f.includes('com.damz.securememory.SecureMemoryPackage'));
  const pkg = read(
    'apps/runner/android/app/src/main/java/com/damz/runner/securememory/SecureMemoryPackage.kt'
  );
  check('runner SecureMemoryPackage declares com.damz.runner.securememory',
    !!pkg && pkg.split('\n')[0].trim() === 'package com.damz.runner.securememory');
}

// --- Task 2: customer two-file package alignment ---
{
  const pkg = read(
    'apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryPackage.kt'
  );
  const mod = read(
    'apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryModule.kt'
  );
  check('customer SecureMemoryPackage declares com.damz.securememory',
    !!pkg && pkg.split('\n')[0].trim() === 'package com.damz.securememory');
  check('customer SecureMemoryModule declares com.damz.securememory',
    !!mod && mod.split('\n')[0].trim() === 'package com.damz.securememory');
  const main = read(
    'apps/customer/android/app/src/main/java/com/damz/customer/MainApplication.kt'
  );
  check('customer MainApplication imports com.damz.securememory.SecureMemoryPackage',
    !!main && main.includes('import com.damz.securememory.SecureMemoryPackage'));
}

// --- Task 3: config plugin + app.json paths ---
{
  const pluginPath = '../../packages/core/plugins/secure-memory/withSecureMemory.ts';
  for (const app of ['customer', 'runner']) {
    const appJson = read(`apps/${app}/app.json`);
    check(`${app} app.json plugin path is ${pluginPath}`,
      !!appJson && appJson.includes(pluginPath));
  }
  const plugin = read('packages/core/plugins/secure-memory/withSecureMemory.ts');
  check('plugin iOS pod dir is ../../../packages/core/native/secure-memory/ios',
    !!plugin && plugin.includes('../../../packages/core/native/secure-memory/ios'));
  check('plugin does not hardcode a single com.damz.securememory.SecureMemoryPackage constant for all apps',
    !!plugin && !/const\s+SECURE_MEMORY_PACKAGE\s*=\s*['"]com\.damz\.securememory\.SecureMemoryPackage['"]/.test(plugin));
  check('plugin derives package per-app (references namespace/applicationId or an argument)',
    !!plugin && /namespace|applicationId|secureMemoryPackage|packageName/i.test(plugin));
}

// --- Task 4: typed not-linked seam; no mymonero in secret path ---
{
  const secretFiles = [
    'packages/core/native/secure-memory/android/src/main/java/com/damz/securememory/SecureMemoryModule.kt',
    'packages/core/native/secure-memory/ios/SecureMemory.swift',
    'apps/customer/android/app/src/main/java/com/damz/customer/securememory/SecureMemoryModule.kt',
    'apps/runner/android/app/src/main/java/com/damz/runner/securememory/SecureMemoryModule.kt',
    'apps/customer/ios/SecureMemory/SecureMemory.swift',
    'apps/runner/ios/SecureMemory/SecureMemory.swift',
  ];
  for (const rel of secretFiles) {
    const f = read(rel);
    if (f == null) {
      // runner iOS is created in Task 5; tolerate absence here, enforced there.
      if (!rel.includes('apps/runner/ios')) {
        failures.push(`missing secret file: ${rel}`);
      }
      continue;
    }
    check(`no react-native-mymonero-core import in ${rel}`,
      !/react-native-mymonero-core/.test(f));
    const hasTypedSeam = /MoneroLibraryNotLinkedError|moneroLibraryNotLinked/.test(f);
    check(`typed not-linked seam present in ${rel}`, hasTypedSeam);
    // Every MoneroCryptoReal method must throw the typed error, not a generic one.
    const realBlock = extractRealBlock(f);
    if (realBlock) {
      const genericThrows = (realBlock.match(/throw\s+(?:Exception|UnsupportedOperationException|Error)\b/g) || []).length;
      check(`no generic throw in MoneroCryptoReal of ${rel}`, genericThrows === 0,
        `${genericThrows} generic throw(s)`);
    }
  }
}

// --- Task 5: runner iOS Swift seam exists ---
{
  const base = 'apps/runner/ios/SecureMemory';
  for (const name of ['SecureMemory.swift', 'SecureMemory.podspec', 'SecureMemory-Bridging-Header.h', 'module.modulemap']) {
    check(`runner iOS ${name} exists`, existsSync(join(ROOT, base, name)));
  }
  const swift = read(`${base}/SecureMemory.swift`);
  check('runner iOS SecureMemory.swift has moneroLibraryNotLinked seam',
    !!swift && /moneroLibraryNotLinked/.test(swift));
  check('runner iOS SecureMemory.swift has @objc(SecureMemory)',
    !!swift && /@objc\(SecureMemory\)/.test(swift));
  check('runner iOS SecureMemory.swift does not import mymonero',
    !!swift && !/react-native-mymonero-core/.test(swift));
}

function extractRealBlock(src) {
  // Kotlin: class MoneroCryptoReal ... { ... }  (naive brace matching)
  const kIdx = src.indexOf('class MoneroCryptoReal');
  if (kIdx >= 0) {
    const open = src.indexOf('{', kIdx);
    return sliceBraces(src, open);
  }
  // Swift: class MoneroCryptoReal: MoneroCrypto { ... }
  const sIdx = src.indexOf('class MoneroCryptoReal');
  if (sIdx >= 0) {
    const open = src.indexOf('{', sIdx);
    return sliceBraces(src, open);
  }
  return null;
}

function sliceBraces(src, open) {
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return src.slice(open);
}

// --- report ---
console.log(`\nSecureMemory consistency: ${passes.length} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL: ${f}`);
  process.exit(1);
} else {
  for (const p of passes) console.log(`  ok: ${p}`);
  console.log('\nAll consistency checks passed.');
}