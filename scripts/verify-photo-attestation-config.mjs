import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readJson = async (path) =>
  JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

const runnerPackage = await readJson('../apps/runner/package.json');
const runnerConfig = await readJson('../apps/runner/app.json');
const dependencies = runnerPackage.dependencies;
const plugins = runnerConfig.expo.plugins;

assert.equal(dependencies['@realreel/photo-attest'], '0.7.1');
assert.equal(dependencies['expo-build-properties'], '~57.0.22');

assert.ok(plugins.includes('@realreel/photo-attest'));
const buildProperties = plugins.find(
  (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties',
);
assert.ok(buildProperties, 'Expo build-properties plugin is required');
assert.equal(buildProperties[1]?.ios?.deploymentTarget, '16.4');
assert.equal(buildProperties[1]?.android?.minSdkVersion, 28);
assert.ok(
  buildProperties[1]?.android?.extraMavenRepos?.includes('https://www.jitpack.io'),
);

console.log('photo attestation configuration verified');
