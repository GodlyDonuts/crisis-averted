#!/usr/bin/env node
/** Deterministic browser-free validation for offline intelligence continuity. */
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import { createHash, webcrypto } from 'crypto';
import path from 'path';
import fs from 'fs';
import os from 'os';

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-continuity-'));

function transpileModule(name, rewriteMap = {}) {
  const output = typescript.transpileModule(fs.readFileSync(path.join(frontendDir, 'src', 'lib', `${name}.ts`), 'utf8'), {
    compilerOptions: { target: typescript.ScriptTarget.ES2020, module: typescript.ModuleKind.ES2020, isolatedModules: true },
    fileName: `${name}.ts`,
  }).outputText;
  let rewritten = output;
  for (const [specifier, replacement] of Object.entries(rewriteMap)) {
    rewritten = rewritten.split(`"${specifier}"`).join(`"${replacement}"`).split(`'${specifier}'`).join(`'${replacement}'`);
  }
  const outPath = path.join(tempDir, `${name}.mjs`);
  fs.writeFileSync(outPath, rewritten);
  return outPath;
}

const retryPath = transpileModule('retryPolicy');
const cacheTypesPath = transpileModule('lastKnownGoodCacheTypes');
transpileModule('osintSnapshotChunks', {
  '@/lib/lastKnownGoodCacheTypes': './lastKnownGoodCacheTypes.mjs',
  '@/lib/retryPolicy': './retryPolicy.mjs',
});
const continuityPath = transpileModule('intelligenceContinuity');
const cachePath = transpileModule('offlineCache', {
  '@/lib/osintSnapshotChunks': './osintSnapshotChunks.mjs',
  '@/lib/lastKnownGoodCacheTypes': './lastKnownGoodCacheTypes.mjs',
});
const cache = await import(pathToFileURL(cachePath).href);
const retry = await import(pathToFileURL(retryPath).href);
const continuityLib = await import(pathToFileURL(continuityPath).href);
const cacheTypes = await import(pathToFileURL(cacheTypesPath).href);
const swBuilder = await import(pathToFileURL(path.join(repoRoot, 'scripts', 'build-service-worker.mjs')).href);

const failures = [];
const assert = (condition, message, details) => { if (!condition) failures.push(`${message}${details === undefined ? '' : ` :: ${JSON.stringify(details)}`}`); };
const assertEqual = (actual, expected, message) => assert(Object.is(actual, expected), message, { actual, expected });
const sha256Text = (text) => createHash('sha256').update(text).digest('hex');

const DOMAIN_COLLECTIONS = {
  conflict: ['mapOfWarsEvents', 'ucdpMeta'],
  connectivity: ['internetOutages', 'internetOutageMeta'],
  environmental: ['naturalEvents'],
  humanitarian: ['reliefwebRecords', 'reliefwebMeta'],
  orbital: ['satellites', 'launches'],
  'transport-aviation': ['militaryAircraft', 'aircraft'],
  maritime: ['vessels'],
  'media-context': ['news', 'gpsInterference', 'webcams', 'gdeltGeoNews', 'gdeltGeoMeta'],
  cyber: ['cyberVulnerabilities', 'cyberVulnerabilityMeta'],
  provenance: ['provenanceLedger'],
};
const DOMAINS = Object.keys(DOMAIN_COLLECTIONS);

function payloadFor(domain, generatedAt) {
  const collections = {};
  const counts = {};
  for (const key of DOMAIN_COLLECTIONS[domain]) {
    collections[key] = key.endsWith('Meta') || key === 'provenanceLedger' ? null : [];
    counts[key] = 0;
  }
  return {
    schemaVersion: `osint-domain-chunk/${domain}/v1`,
    domain,
    title: `${domain} fixture`,
    snapshotSchemaVersion: 'osint-snapshot/v2-domain-chunked',
    snapshotFetchedAt: generatedAt,
    priority: DOMAINS.indexOf(domain) + 1,
    critical: ['conflict', 'connectivity', 'environmental'].includes(domain),
    dependencies: [],
    collections,
    collectionMetadata: {},
    counts,
    recordCounts: { ...counts },
    sourceIds: ['fixture-source'],
    retrieval: { earliestRetrievedAt: generatedAt, latestRetrievedAt: generatedAt, retrievalStates: ['ok'], freshnessStates: ['current'], preservedOrStale: false },
  };
}

function makeFixture(generatedAt, mutatePayloads = null, mutateManifest = null) {
  const rawPayloads = new Map(DOMAINS.map((domain) => [domain, payloadFor(domain, generatedAt)]));
  if (mutatePayloads) mutatePayloads(rawPayloads);
  const payloadTexts = new Map([...rawPayloads].map(([domain, payload]) => [domain, JSON.stringify(payload)]));
  const chunks = DOMAINS.map((domain, index) => {
    const payloadText = payloadTexts.get(domain);
    const payload = rawPayloads.get(domain);
    return {
      id: domain,
      title: payload.title,
      schemaVersion: payload.schemaVersion,
      path: `data/osint/${domain}.v1.json`,
      relativePath: `${domain}.v1.json`,
      bytes: new TextEncoder().encode(payloadText).byteLength,
      sha256: sha256Text(payloadText),
      priority: index + 1,
      critical: payload.critical,
      dependencies: [],
      collections: Object.keys(payload.collections),
      counts: { ...payload.counts },
      recordCounts: { ...payload.recordCounts },
      collectionCount: Object.keys(payload.collections).length,
      sourceIds: payload.sourceIds,
      retrieval: payload.retrieval,
    };
  });
  const manifest = {
    schemaVersion: 'osint-snapshot-manifest/v1',
    snapshotSchemaVersion: 'osint-snapshot/v2-domain-chunked',
    generatedAt,
    snapshot: { fetchedAt: generatedAt, sources: {}, errors: [] },
    publication: {
      ordering: 'deterministic-priority',
      deterministicOrdering: true,
      atomicPublication: 'manifest cursor',
      chunkCount: chunks.length,
      totalChunkBytes: chunks.reduce((sum, chunk) => sum + chunk.bytes, 0),
      combinedSha256: sha256Text(chunks.map((chunk) => `${chunk.id}:${chunk.sha256}`).join('\n')),
    },
    legacyArtifact: { schemaVersion: 'osint-snapshot/v2-domain-chunked', path: 'data/osint-snapshot.json', bytes: 2, sha256: sha256Text('{}'), compatibility: 'fixture' },
    chunks,
  };
  if (mutateManifest) mutateManifest(manifest);
  return {
    manifest,
    input: {
      manifestText: JSON.stringify(manifest),
      manifestRetrievedAtMs: Date.parse(generatedAt),
      chunks: chunks.map((reference) => ({ reference, payloadText: payloadTexts.get(reference.id), retrievedAtMs: Date.parse(generatedAt) })),
    },
  };
}

console.log('[offline-continuity] validated cache round-trip, exact age, migration, corruption, expiry');
{
  const generatedAt = '2026-01-01T00:00:00.000Z';
  const nowMs = Date.parse('2026-01-01T00:10:00.000Z');
  const storage = cache.createMemoryLastKnownGoodStorage();
  const fixture = makeFixture(generatedAt);
  const saved = await cache.saveLastKnownGoodSnapshot(storage, fixture.input, { nowMs: Date.parse(generatedAt) });
  assertEqual(saved.saved, true, 'validated generation saves');
  assertEqual(saved.alreadyCached, false, 'first save is not reported duplicate');
  const loaded = await cache.loadLastKnownGoodSnapshot(storage, { nowMs });
  assertEqual(loaded.status, 'hit', 'validated generation loads');
  assertEqual(loaded.chunks.length, DOMAINS.length, 'all canonical chunks restored');
  assertEqual(loaded.provenance.cacheAgeMs, 600000, 'exact cache age is disclosed');
  assertEqual(loaded.provenance.freshness, 'fresh', 'freshness classified');
  assertEqual(loaded.provenance.integrityValidated, true, 'integrity validation disclosed');
  assertEqual(loaded.provenance.checksumValidated, true, 'metadata checksum validation disclosed');
  assert(loaded.provenance.publicationSha256 === fixture.manifest.publication.combinedSha256, 'publication hash disclosed');

  const artifactKey = [...storage.artifacts.keys()].find((key) => key.endsWith(':conflict'));
  const original = structuredClone(storage.artifacts.get(artifactKey));
  const tampered = structuredClone(original);
  tampered.payloadText = tampered.payloadText.replace('fixture', 'TAMPERED');
  storage.artifacts.set(artifactKey, tampered);
  const corrupt = await cache.loadLastKnownGoodSnapshot(storage, { nowMs });
  assert(corrupt.status !== 'hit' || corrupt.chunks.every((chunk) => chunk.reference.id !== 'conflict'), 'tampered bytes never used');
  storage.artifacts.set(artifactKey, original);

  const migrationStorage = cache.createMemoryLastKnownGoodStorage();
  await cache.saveLastKnownGoodSnapshot(migrationStorage, fixture.input, { nowMs: Date.parse(generatedAt) });
  const migrationKey = [...migrationStorage.artifacts.keys()].find((key) => key.endsWith(':conflict'));
  const legacy = structuredClone(migrationStorage.artifacts.get(migrationKey));
  legacy.schemaVersion = 'godseye-last-known-good-artifact/v1';
  delete legacy.checksum;
  delete legacy.freshUntilMs;
  delete legacy.expiresAtMs;
  migrationStorage.artifacts.set(migrationKey, legacy);
  const migrated = await cache.loadLastKnownGoodSnapshot(migrationStorage, { nowMs });
  assertEqual(migrated.status, 'hit', 'legacy artifact migrates only after cryptographic validation');
  assertEqual(migrated.provenance.migration.performed, true, 'migration disclosed');

  const expired = await cache.loadLastKnownGoodSnapshot(storage, { nowMs: Date.parse(generatedAt) + cache.LKG_CACHE_EXPIRES_MS + 1 });
  assert(expired.status !== 'hit', 'absolute expiry is fail-closed');
}

console.log('[offline-continuity] write guardrails reject count drift, oversize, and secret-shaped artifacts');
{
  const fixture = makeFixture('2026-01-01T01:00:00.000Z', null, (manifest) => {
    manifest.chunks.find((chunk) => chunk.id === 'conflict').counts.mapOfWarsEvents = 99;
  });
  const rejected = await cache.saveLastKnownGoodSnapshot(cache.createMemoryLastKnownGoodStorage(), fixture.input);
  assertEqual(rejected.saved, false, 'count drift rejects cache write');
  assert(rejected.error?.includes('manifest count drift') || rejected.error?.includes('byte-count drift') || rejected.error?.includes('SHA-256 drift'), 'drift reason disclosed', rejected.error);

  const oversized = await cache.saveLastKnownGoodSnapshot(cache.createMemoryLastKnownGoodStorage(), makeFixture('2026-01-01T01:10:00.000Z').input, { maxArtifactBytes: 10 });
  assertEqual(oversized.saved, false, 'single-artifact byte cap rejects write');
  assert(oversized.error?.includes('single-artifact guardrail'), 'oversize guardrail disclosed');

  const secretFixture = makeFixture('2026-01-01T01:20:00.000Z', null, (manifest) => {
    manifest.chunks[0].path = 'data/osint/conflict-secret.v1.json';
  });
  const secretRejected = await cache.saveLastKnownGoodSnapshot(cache.createMemoryLastKnownGoodStorage(), secretFixture.input);
  assertEqual(secretRejected.saved, false, 'secret-shaped artifact path rejected');
}

console.log('[offline-continuity] retention/eviction bounds');
{
  const storage = cache.createMemoryLastKnownGoodStorage();
  const options = { maxGenerations: 1, maxTotalBytes: 2000000 };
  const first = await cache.saveLastKnownGoodSnapshot(storage, makeFixture('2026-01-01T02:00:00.000Z').input, { ...options, nowMs: Date.parse('2026-01-01T02:00:00.000Z') });
  const second = await cache.saveLastKnownGoodSnapshot(storage, makeFixture('2026-01-01T02:05:00.000Z').input, { ...options, nowMs: Date.parse('2026-01-01T02:05:00.000Z') });
  assert(first.saved && second.saved, 'two generations write');
  const loaded = await cache.loadLastKnownGoodSnapshot(storage, { ...options, nowMs: Date.parse('2026-01-01T02:05:00.000Z') });
  assertEqual(loaded.status, 'hit', 'newest bounded generation loads');
  assertEqual(loaded.provenance.generationCount <= 1, true, 'generation cap enforced');
  assert(second.provenance.eviction.evictedGenerationCount >= 1 || loaded.provenance.eviction.evictedGenerationCount >= 1, 'eviction disclosed');
}

console.log('[offline-continuity] continuity modes are distinct and truthful');
{
  const emptyCache = cacheTypes.createEmptyLastKnownGoodCacheProvenance();
  const chunk = (status, dataOrigin = 'network') => ({ status, retainedFromPrevious: status === 'degraded', dataOrigin });
  const runtime = (overrides = {}) => ({
    phase: 'complete', manifestLoaded: true, criticalReady: true, criticalComplete: true, evidencePending: false, complete: true, stale: false,
    error: null, refreshInProgress: false, lastCheckedAt: 1, lastCompletedAt: 1, snapshotFetchedAt: '2026-01-01T00:00:00.000Z',
    chunks: { conflict: chunk('loaded'), connectivity: chunk('loaded'), environmental: chunk('loaded') },
    loadedChunkCount: 3, usableChunkCount: 3, totalChunkCount: 3, loadedBytes: 100, totalBytes: 100,
    integrity: 'verified', dataOrigin: 'network-live', cache: emptyCache,
    retry: retry.idleRetryState(5), polling: { baseIntervalMs: 300000, nextPollAtMs: null, consecutiveFailures: 0, backoffInUse: false, maxBackoffAttempts: 5 },
    ...overrides,
  });
  assertEqual(continuityLib.classifyIntelligenceContinuity({ runtime: runtime(), conflictSource: 'live', conflictLoading: false }).mode, 'live-current', 'live classification');
  assertEqual(continuityLib.classifyIntelligenceContinuity({ runtime: runtime({ complete: false, usableChunkCount: 1, chunks: { conflict: chunk('loaded'), connectivity: chunk('pending'), environmental: chunk('pending') } }), conflictSource: 'live', conflictLoading: false }).mode, 'pending-chunks', 'pending classification');
  assertEqual(continuityLib.classifyIntelligenceContinuity({ runtime: runtime({ chunks: {}, usableChunkCount: 0, phase: 'failed', complete: false }), conflictSource: null, conflictLoading: false }).mode, 'unavailable-source', 'unavailable classification');
  assertEqual(continuityLib.classifyIntelligenceContinuity({ runtime: runtime({ dataOrigin: 'memory-retained' }), conflictSource: 'fallback', conflictLoading: false }).mode, 'retained-prior-snapshot', 'retained classification');
  const usedCache = { ...emptyCache, status: 'used', used: true, publicationSha256: 'abc123', cachedAtMs: 1000, activatedAtMs: 2000, cacheAgeMs: 5000, artifactCount: 3, bytes: 100, maxBytes: 1000, maxGenerations: 2, generationCount: 1, integrityValidated: true, checksumValidated: true, migration: { performed: false, detail: null }, eviction: cacheTypes.emptyCacheEvictionSummary(), issues: [] };
  const cached = continuityLib.classifyIntelligenceContinuity({ runtime: runtime({ dataOrigin: 'offline-cache', cache: usedCache }), conflictSource: null, conflictLoading: false, nowMs: 6000 });
  assertEqual(cached.mode, 'cached-offline', 'offline cache classification');
  assert(cached.cacheDisclosure.includes('exact cache age') && cached.cacheDisclosure.includes('no offline write/sync'), 'exact age and no-sync disclosure present');
  assertEqual(continuityLib.formatExactAgeMs(3723004), '1h 02m 03s', 'exact age formatting');
}

console.log('[offline-continuity] retry policy deterministic bounds');
{
  const policy = { baseDelayMs: 2000, multiplier: 1.6, maxDelayMs: 30000, jitterRatio: 0.2, maxAttempts: 5 };
  assertEqual(retry.computeBackoffDelayMs(1, policy, 0.5), 2000, 'deterministic midpoint first retry');
  assertEqual(retry.computeBackoffDelayMs(2, policy, 0.5), 4000, 'deterministic midpoint second retry');
  assert(retry.computeBackoffDelayMs(1, policy, 0) >= 1600 && retry.computeBackoffDelayMs(1, policy, 0.999) < 2400, 'jitter bounds enforced');
  assertEqual(retry.computeBackoffDelayMs(99, policy, 0.5), 30000, 'backoff capped');
}

console.log('[offline-continuity] service-worker truth boundaries and integration guards');
{
  const selected = swBuilder.selectShellPrecacheFiles(['index.html', '404.html', '_next/static/app.js', '_next/static/chunk.js.map', 'wasm/godseye-core.wasm', 'data/ne_110m_admin_0_countries.geojson', 'data/osint/manifest.json', 'textures/earth.jpg', 'manifest.webmanifest']);
  assert(selected.includes('./_next/static/app.js') && selected.includes('./wasm/godseye-core.wasm'), 'shell precache includes static assets');
  assert(!selected.some((entry) => entry.includes('data/osint') || entry.endsWith('.map')), 'OSINT data/source maps excluded');
  const rendered = swBuilder.renderServiceWorker({ version: 'fixture', precache: selected });
  assert(rendered.includes("path.startsWith('data/')") && rendered.includes('offline writes'), 'worker bypasses data and denies offline writes');
  const snapshotHook = fs.readFileSync(path.join(frontendDir, 'src', 'hooks', 'useOsintSnapshot.ts'), 'utf8');
  const conflictHook = fs.readFileSync(path.join(frontendDir, 'src', 'hooks', 'useConflictEvents.ts'), 'utf8');
  const exportSource = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'analystExport.ts'), 'utf8');
  assert(snapshotHook.includes('saveLastKnownGoodSnapshot') && snapshotHook.includes('loadLastKnownGoodSnapshot'), 'validated cache integrated');
  assert(snapshotHook.includes('executeWithBoundedRetry') && snapshotHook.includes('OSINT_POLL_RETRY_POLICY'), 'snapshot bounded jitter backoff present');
  assert(snapshotHook.includes('inFlightRef') && snapshotHook.includes('AbortController') && snapshotHook.includes('cycleSeqRef'), 'snapshot generation/cancellation/overlap protection present');
  assert(conflictHook.includes('inFlightRef.current') && conflictHook.includes('AbortController') && conflictHook.includes('CONFLICT_REFRESH_RETRY_POLICY'), 'conflict overlap/cancellation/backoff guards present');
  assert(!exportSource.includes('controls:') && exportSource.includes('cacheDisclosure'), 'export excludes controls but includes cache disclosure');
}

if (failures.length > 0) {
  console.error(`offline continuity validation failed (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('offline continuity validation passed');
