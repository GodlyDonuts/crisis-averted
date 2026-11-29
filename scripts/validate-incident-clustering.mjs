#!/usr/bin/env node
/**
 * Deterministic validation and benchmark harness for catalog batch 23 incident clustering.
 * It verifies native H3 decomposition, exact counts, input-order independence, antimeridian
 * and polar behavior, invalid-coordinate disclosure, threshold semantics, playback-lens
 * determinism, radius/color/expansion contracts, and fixed-seed dense-population performance.
 */
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import fs from 'fs';
import { performance } from 'perf_hooks';

const require = createRequire(import.meta.url);
const { cellToParent, latLngToCell } = require('../frontend/node_modules/h3-js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));

const tempDir = fs.mkdtempSync(path.join(frontendDir, '.incident-cluster-validation-'));
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));
function transpileRelative(relative, outputName) {
  const sourcePath = path.join(frontendDir, relative);
  let source = fs.readFileSync(sourcePath, 'utf8');
  source = source
    .replaceAll('@/lib/incidentTime', './incidentTime.mjs')
    .replaceAll('@/lib/spatialPrecision', './spatialPrecision.mjs');
  const result = typescript.transpileModule(source, {
    compilerOptions: { target: typescript.ScriptTarget.ES2022, module: typescript.ModuleKind.ES2022, isolatedModules: true },
    fileName: sourcePath,
  });
  if (result.diagnostics?.some((diagnostic) => diagnostic.category === typescript.DiagnosticCategory.Error)) {
    throw new Error(`${relative} failed to transpile`);
  }
  fs.writeFileSync(path.join(tempDir, outputName), result.outputText);
}
try {
  transpileRelative(path.join('src', 'lib', 'incidentTime.ts'), 'incidentTime.mjs');
  transpileRelative(path.join('src', 'lib', 'spatialPrecision.ts'), 'spatialPrecision.mjs');
  transpileRelative(path.join('src', 'lib', 'globeRendering.ts'), 'globeRendering.mjs');
  transpileRelative(path.join('src', 'lib', 'incidentClustering.ts'), 'incidentClustering.mjs');
} catch (error) {
  fs.rmSync(tempDir, { recursive: true, force: true });
  throw error;
}
const m = await import(pathToFileURL(path.join(tempDir, 'incidentClustering.mjs')).href);
const rendering = await import(pathToFileURL(path.join(tempDir, 'globeRendering.mjs')).href);

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
}
function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`assertion failed: ${message} — expected ${expected}, got ${actual}`);
}
function nearly(actual, expected, epsilon, message) {
  assert(Math.abs(actual - expected) <= epsilon, `${message} — expected ${expected}±${epsilon}, got ${actual}`);
}
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
function event(id, lat, lng, overrides = {}) {
  const occurredAt = Date.UTC(2025, 0, 1) + (id * 7919) % 86400000;
  return {
    id: `ev-${String(id).padStart(5, '0')}`,
    lat, lng, precision: 6,
    severity: overrides.severity ?? ['low', 'medium', 'high', 'critical'][id % 4],
    category: overrides.category ?? ['airstrike', 'shelling', 'ground-combat', 'explosion'][id % 4],
    categoryGroup: overrides.categoryGroup ?? ['air', 'fires', 'ground', 'fires'][id % 4],
    date: new Date(occurredAt).toISOString().slice(0, 10),
    occurredAt,
    updatedAt: occurredAt + 1000,
    killed: id % 7,
    countedCasualties: id % 7,
    displaced: id % 11,
    country: `country-${id % 9}`,
    conflict: `conflict-${id % 4}`,
    theater: `theater-${id % 3}`,
    region: `region-${id % 5}`,
    title: overrides.title ?? `deterministic incident ${id}`,
    detail: null,
    verified: id % 3 !== 0,
    sourceName: id % 2 ? 'ACLED' : 'UCDP',
    sourceUrl: null,
    sources: [],
    intensity: overrides.intensity ?? ((id * 37) % 100) / 100,
    sourceFamily: id % 2 ? 'acled' : 'ucdp',
    ucdp: id % 2 ? undefined : { wherePrecision: id % 5 === 0 ? 3 : 1 },
    incident: id % 13 === 0 ? { confidence: 'corroborated' } : undefined,
    occurrence: id % 10 === 0
      ? { start: occurredAt, end: occurredAt + 86400000, precision: 'day', label: 'source day precision', exactInstantUnknown: true }
      : { start: occurredAt, end: occurredAt, precision: 'second', label: 'source timestamp', exactInstantUnknown: false },
    ...overrides,
  };
}
function signature(frame) {
  return frame.glyphs.map((glyph) => [
    glyph.glyphKind,
    glyph.key,
    glyph.lat.toFixed(12),
    glyph.lng.toFixed(12),
    glyph.representedEventCount,
    glyph.glyphKind === 'cluster' ? glyph.cluster.memberIds.join(',') : glyph.event.id,
  ].join('|')).join('\n');
}
function frameAssignments(frame) {
  const out = new Map();
  for (const glyph of frame.glyphs) {
    if (glyph.glyphKind === 'event') out.set(glyph.event.id, { cell: glyph.cell, kind: 'event', count: 1 });
    else for (const id of glyph.cluster.memberIds) out.set(id, { cell: glyph.cell, kind: 'cluster', count: glyph.cluster.count });
  }
  return out;
}

const checks = [];

// Resolution bands and predictable expansion targets.
assertEqual(m.incidentClusterResolutionForAltitude(2), 1, 'high-altitude H3 r1');
assertEqual(m.incidentClusterResolutionForAltitude(1.35), 1, 'upper inclusive r1');
assertEqual(m.incidentClusterResolutionForAltitude(1.349), 2, 'r2 boundary');
assertEqual(m.incidentClusterResolutionForAltitude(0.72), 2, 'upper inclusive r2');
assertEqual(m.incidentClusterResolutionForAltitude(0.719), 3, 'r3 boundary');
assertEqual(m.incidentClusterResolutionForAltitude(0.42), 3, 'upper inclusive r3');
assertEqual(m.incidentClusterResolutionForAltitude(0.419), 4, 'r4 boundary');
assertEqual(m.incidentClusterResolutionForAltitude(0.26), 4, 'upper inclusive r4');
assertEqual(m.incidentClusterResolutionForAltitude(0.259), 5, 'r5 boundary');
for (const resolution of [1, 2, 3, 4]) {
  const target = m.incidentClusterExpansionTarget(resolution);
  assertEqual(target.resolution, resolution + 1, `r${resolution} expands one native step`);
  assertEqual(m.incidentClusterResolutionForAltitude(target.altitude), resolution + 1, `r${resolution} expansion altitude lands in child band`);
}
assertEqual(m.incidentClusterExpansionTarget(5), null, 'finest resolution inspects rather than zooming');
checks.push('resolution-expansion-contract');

// Dense clustered fixture. Reverse input order must produce exactly the same assignments,
// order, positions, and exact counts because canonical member ordering precedes arithmetic.
const dense = [];
for (let id = 0; id < 520; id += 1) {
  const band = Math.floor(id / 130);
  dense.push(event(id, 34 + (id % 13) * 0.012 + band * 7, 44 + Math.floor((id % 130) / 13) * 0.012, { intensity: id < 8 ? 0.99 - id * 0.01 : (id % 89) / 100 }));
}
const originalIds = dense.map((item) => item.id);
const model = m.buildIncidentClusterModel(dense);
assert(model.inputEventCount > m.INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD, 'dense fixture activates clustering');
const reversed = [...dense].reverse();
const reverseModel = m.buildIncidentClusterModel(reversed);
for (const resolution of [1, 2, 3, 4, 5]) {
  const frame = model.frames[resolution];
  const reverseFrame = reverseModel.frames[resolution];
  assertEqual(frame.representedEventCount, dense.length, `r${resolution} represents every input exactly once`);
  assertEqual(signature(frame), signature(reverseFrame), `r${resolution} input-order-independent glyph signature`);
  assert(frame.clusters.length > 0, `r${resolution} has multi-incident clusters`);
  for (const cluster of frame.clusters) {
    assertEqual(cluster.count, cluster.members.length, `r${resolution} exact member count`);
    assertEqual(new Set(cluster.memberIds).size, cluster.memberIds.length, `r${resolution} unique member ids in cell`);
    assert(cluster.maxIntensity >= 0 && cluster.maxIntensity <= 1, `r${resolution} intensity bounded`);
    const severitySum = Object.values(cluster.severityCounts).reduce((sum, count) => sum + count, 0);
    assertEqual(severitySum, cluster.count, `r${resolution} severity histogram exact`);
    const categorySum = cluster.categoryComposition.reduce((sum, entry) => sum + entry.count, 0);
    assertEqual(categorySum, cluster.count, `r${resolution} category composition exact`);
    const precisionSum = cluster.precisionComposition.reduce((sum, entry) => sum + entry.count, 0);
    assertEqual(precisionSum, cluster.count, `r${resolution} precision composition exact`);
    assert(cluster.verifiedCount + cluster.unverifiedCount === cluster.count, `r${resolution} verification exact`);
    assert(cluster.spatiallyUncertainCount <= cluster.count && cluster.unknownSpatialCount <= cluster.count, `r${resolution} uncertainty counts bounded`);
    assertEqual(cluster.severityCounts.critical, 0, `r${resolution} critical incidents exempt from cluster absorption`);
    assert(cluster.exemptCriticalCount <= cluster.count + 10, `r${resolution} exempt critical disclosure bounded`);
  }
}
assertEqual(dense.map((item) => item.id).join(','), originalIds.join(','), 'input array order not mutated');
assertEqual(model.frames[5].exemptCriticalEventCount, dense.filter((item) => item.severity === 'critical').length, 'critical exemption count exact');
assert(!model.frames[5].clusters.some((cluster) => cluster.memberIds.some((id) => dense.find((item) => item.id === id)?.severity === 'critical')), 'no critical member inside a cluster');
checks.push('exact-count-input-order-determinism');

// Native parent decomposition: child counts grouped by cellToParent must exactly equal each
// parent-resolution glyph count, whether the parent is a singleton or cluster glyph.
for (const fineResolution of [2, 3, 4, 5]) {
  const coarseResolution = fineResolution - 1;
  const fine = model.frames[fineResolution];
  const coarse = model.frames[coarseResolution];
  const coarseCounts = new Map();
  for (const glyph of coarse.glyphs) if (glyph.cell) coarseCounts.set(glyph.cell, (coarseCounts.get(glyph.cell) ?? 0) + glyph.representedEventCount);
  const expected = new Map();
  for (const glyph of fine.glyphs) {
    if (!glyph.cell) continue;
    const parent = cellToParent(glyph.cell, coarseResolution);
    expected.set(parent, (expected.get(parent) ?? 0) + glyph.representedEventCount);
  }
  assertEqual(expected.size, coarseCounts.size, `r${fineResolution}->r${coarseResolution} parent population exact`);
  for (const [cell, count] of expected) assertEqual(coarseCounts.get(cell), count, `r${fineResolution} child counts decompose exactly into parent ${cell}`);
  for (const cluster of fine.clusters) {
    assertEqual(cluster.parentCell, cellToParent(cluster.cell, fineResolution - 1), `r${fineResolution} stored parent is native H3 parent`);
  }
}
checks.push('native-h3-zoom-decomposition');

// Antimeridian-adjacent points are assigned to H3 geometry rather than longitude arithmetic.
{
  const pair = [event(9000, 0, 179.995, { severity: 'high' }), event(9001, 0, -179.995, { severity: 'high' })];
  for (let id = 9002; id < 9210; id += 1) pair.push(event(id, 20 + (id % 20) * 0.02, 60 + Math.floor((id % 100) / 20) * 0.02));
  const anti = m.buildIncidentClusterModel(pair);
  const cell5a = latLngToCell(0, 179.995, 5);
  const cell5b = latLngToCell(0, -179.995, 5);
  assertEqual(cell5a, cell5b, 'fixture crosses antimeridian inside one r5 cell');
  const frame = anti.frames[5];
  const assignments = frameAssignments(frame);
  assertEqual(assignments.get('ev-09000').cell, cell5a, 'east antimeridian H3 assignment');
  assertEqual(assignments.get('ev-09001').cell, cell5a, 'west antimeridian H3 assignment');
  assertEqual(assignments.get('ev-09000').kind, 'cluster', 'antimeridian pair clustered together');
  const cluster = frame.clusters.find((item) => item.cell === cell5a);
  assert(cluster, 'antimeridian cluster exists');
  assert(Math.abs(cluster.lng) > 120, `spherical centroid does not collapse antimeridian longitude to zero (got ${cluster.lng})`);
  assertEqual(cluster.count, 2, 'antimeridian exact count');
}
checks.push('antimeridian-spherical-centroid');

// Polar coordinates are valid H3 inputs; malformed rows stay visible as explicit singletons.
{
  const polar = [event(9300, 90, 0), event(9301, -90, 170), event(9302, Number.NaN, 20), event(9303, 95, 20)];
  for (let id = 9304; id < 9510; id += 1) polar.push(event(id, -30 + (id % 30) * 0.01, -100 + Math.floor((id % 120) / 30) * 0.01));
  const polarModel = m.buildIncidentClusterModel(polar);
  const frame = polarModel.frames[5];
  assertEqual(frame.representedEventCount, polar.length - 2, 'valid polar population represented exactly once');
  assert(frameAssignments(frame).get('ev-09300').cell, 'north pole receives H3 cell');
  assert(frameAssignments(frame).get('ev-09301').cell, 'south pole receives H3 cell');
  assertEqual(frameAssignments(frame).has('ev-09302'), false, 'NaN coordinate is not spatially fabricated');
  assertEqual(frameAssignments(frame).has('ev-09303'), false, 'out-of-range latitude is not spatially fabricated');
  assertEqual(frame.unassignableEventCount, 2, 'exact unassignable count');
  assertEqual(polarModel.invalidCoordinateCount, 2, 'model-level invalid count exact');
  assertEqual(frame.representedEventCount + frame.unassignableEventCount, polar.length, 'spatial representation plus integrity omissions partition input exactly');
}
checks.push('polar-invalid-coordinate-truthfulness');

// Threshold, playback-lens/frame-input determinism, selected-identity mapping, radius binding.
{
  const small = dense.slice(0, m.INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD);
  const smallModel = m.buildIncidentClusterModel(small);
  for (const altitude of [2, 0.5, 0.1]) {
    const frame = m.incidentGlyphFrameForAltitude(smallModel, altitude);
    assert(!frame.clusteringActive, `raw regime at ${altitude}`);
    assertEqual(frame.glyphs.length, small.length, 'raw regime one glyph per incident');
  }
  assertEqual(m.incidentGlyphFrameForAltitude(model, 2).resolution, 1, 'dense high zoom frame r1');
  assertEqual(m.incidentGlyphFrameForAltitude(model, 0.5).resolution, 3, 'dense local frame r3');
  assertEqual(m.incidentGlyphFrameForAltitude(model, 0.1).resolution, 5, 'dense finest frame r5');

  const playbackLens = dense.filter((item, index) => index % 3 !== 0);
  const playbackA = m.buildIncidentClusterModel(playbackLens);
  const playbackB = m.buildIncidentClusterModel([...playbackLens]);
  assertEqual(signature(playbackA.frames[4]), signature(playbackB.frames[4]), 'playback-lensed equivalent arrays produce same deterministic frame');
  assertEqual(playbackA.frames[4].representedEventCount, playbackLens.length, 'playback lens count exact');

  const selectedId = dense[7].id;
  const selectedGlyphs = model.frames[5].glyphsByEventId.get(selectedId);
  assert(selectedGlyphs?.length === 1, 'selected incident maps to exactly one containing glyph');
  assert(selectedGlyphs[0].representedEventCount >= 1, 'containing glyph count truthful');

  nearly(m.incidentClusterRadius(2), m.INCIDENT_CLUSTER_RADIUS_BINDING.min + m.INCIDENT_CLUSTER_RADIUS_BINDING.coefficient, 1e-12, 'sqrt radius count 2');
  assert(m.incidentClusterRadius(100) > m.incidentClusterRadius(10), 'sqrt radius monotonic');
  assertEqual(m.incidentClusterRadius(100000), m.INCIDENT_CLUSTER_RADIUS_BINDING.max, 'sqrt radius bounded');
}
checks.push('threshold-playback-selection-radius');

// Glyph-level adaptive culling is explicitly separated from aggregation: source counts are
// exact represented-incident counts while glyph counts measure render symbols. Preservation is
// key-deduped even when feed refresh replaces object identity.
{
  const frame = model.frames[2];
  const cap = 17;
  const selection = rendering.selectViewportAdaptiveItems(frame.glyphs, {
    focusLat: 34,
    focusLng: 44,
    detailLevel: 1,
    cap,
    preserve: [],
    keyOf: (glyph) => glyph.key,
  });
  assert(selection.selected.length <= cap, 'regular clustered glyph cap honored');
  assertEqual(selection.total, frame.glyphs.length, 'glyph selection total exact');
  assertEqual(selection.rendered + selection.omitted, frame.glyphs.length, 'glyph culling partition exact');
  const represented = selection.selected.reduce((sum, glyph) => sum + glyph.representedEventCount, 0);
  assert(represented <= frame.inputEventCount, 'represented source count bounded by input');
  const clusteredRepresented = selection.selected.reduce((sum, glyph) => sum + (glyph.glyphKind === 'cluster' ? glyph.representedEventCount : 0), 0);
  assert(clusteredRepresented <= frame.clusteredEventCount, 'clustered representation count bounded');
  const preservedGlyph = frame.glyphs.find((glyph) => glyph.glyphKind === 'cluster') ?? frame.glyphs[0];
  const equivalentRefreshedGlyph = { ...preservedGlyph };
  const preservedSelection = rendering.selectViewportAdaptiveItems(frame.glyphs, {
    focusLat: -70,
    focusLng: 170,
    detailLevel: 0,
    cap,
    preserve: [equivalentRefreshedGlyph],
    keyOf: (glyph) => glyph.key,
  });
  assertEqual(preservedSelection.forcedIncluded, 1, 'selected containing glyph force-included once by stable key');
  assert(preservedSelection.selected.some((glyph) => glyph.key === preservedGlyph.key), 'selected cluster survives viewport culling');
  assert(preservedSelection.selected.length <= cap + 1, 'forced selected glyph does not consume a regular cap slot');
}
checks.push('aggregation-culling-ledger-separation');

// Fixed-seed realistic dense benchmark: localized corridors plus sparse global background.
{
  const random = rng(23);
  const benchmarkEvents = [];
  const corridors = [[34, 44], [48, 35], [9, 44], [15, 32]];
  for (let id = 0; id < 2500; id += 1) {
    const corridor = corridors[id % corridors.length];
    const clustered = id < 2100;
    const lat = clustered ? corridor[0] + (random() - 0.5) * (id % 5 === 0 ? 6 : 0.7) : -60 + random() * 130;
    const lng = clustered ? corridor[1] + (random() - 0.5) * (id % 5 === 0 ? 8 : 0.7) : -180 + random() * 360;
    benchmarkEvents.push(event(id, lat, lng));
  }
  const t0 = performance.now();
  const benchmarkModel = m.buildIncidentClusterModel(benchmarkEvents);
  const buildMs = performance.now() - t0;
  assertEqual(benchmarkModel.frames[1].representedEventCount, 2500, 'benchmark r1 exact population');
  assertEqual(benchmarkModel.frames[5].representedEventCount, 2500, 'benchmark r5 exact population');
  const t1 = performance.now();
  let glyphTotal = 0;
  for (let iteration = 0; iteration < 240; iteration += 1) {
    const frame = m.incidentGlyphFrameForAltitude(benchmarkModel, [2, 1, 0.5, 0.3, 0.1][iteration % 5]);
    glyphTotal += frame.glyphs.length;
  }
  const lookupMs = (performance.now() - t1) / 240;
  assert(buildMs < 2500, `fixed dense model build benchmark within generous budget (${buildMs.toFixed(2)}ms)`);
  assert(lookupMs < 2, `cached frame lookup benchmark (${lookupMs.toFixed(4)}ms)`);
  console.log(`benchmark: 2500 fixed-seed incidents all-resolution build ${buildMs.toFixed(2)}ms; cached altitude frame lookup ${lookupMs.toFixed(4)}ms; glyphTotal=${glyphTotal}`);
}
checks.push('fixed-seed-dense-benchmark');

fs.rmSync(tempDir, { recursive: true, force: true });
console.log(`incident clustering validation passed (${checks.length} groups): ${checks.join(', ')}`);
