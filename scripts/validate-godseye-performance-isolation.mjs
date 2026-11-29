#!/usr/bin/env node
/**
 * Deterministic validation harness for catalog batch 26: truthful Godseye performance
 * observability, permalink persistence, root fallback copy, and layer-error isolation.
 * No wall clock, network, randomness, WebGL, or browser DOM is used. TypeScript modules are
 * transpiled with the repository-pinned compiler into an OS temporary directory only.
 */
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import os from 'os';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-perf-isolation-'));

function fileUrl(filePath) {
  let resolved = path.resolve(filePath).replace(/\\/g, '/');
  if (!resolved.startsWith('/')) resolved = `/${resolved}`;
  return `file://${resolved}`;
}

function transpile(relativeSource, outputName) {
  const sourcePath = path.join(frontendDir, 'src', ...relativeSource.split('/'));
  const result = typescript.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: {
      target: typescript.ScriptTarget.ES2022,
      module: typescript.ModuleKind.ES2022,
      isolatedModules: true,
    },
  });
  const errors = (result.diagnostics ?? []).filter((diagnostic) => diagnostic.category === typescript.DiagnosticCategory.Error);
  if (errors.length > 0) {
    for (const diagnostic of errors) console.error(typescript.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    throw new Error(`${relativeSource} failed to transpile`);
  }
  const outputPath = path.join(tempDir, outputName);
  fs.writeFileSync(outputPath, result.outputText);
  return import(fileUrl(outputPath));
}

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
}
function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`assertion failed: ${message} — expected ${expected}, got ${actual}`);
}
function assertClose(actual, expected, message) {
  if (Math.abs(actual - expected) > 1e-9) throw new Error(`assertion failed: ${message} — expected ${expected}, got ${actual}`);
}

const perf = await transpile('lib/globePerformance.ts', 'globePerformance.mjs');
const isolation = await transpile('lib/layerErrorIsolation.ts', 'layerErrorIsolation.mjs');
const rendering = await transpile('lib/globeRendering.ts', 'globeRendering.mjs');
const urlState = await transpile('lib/operatorUrlState.ts', 'operatorUrlState.mjs');

const checks = [];

// --- Fixed-window frame metrics and deterministic formatting ------------------------------------
{
  const monitor = new perf.FrameWindowMonitor({ windowFrames: 8, warmupFrames: 4 });
  for (let index = 0; index < 4; index += 1) {
    assertEqual(monitor.sample(50), null, `warmup frame ${index + 1} emits no window`);
  }
  const deltas = [10, 12, 14, 16, 18, 20, 22, 24];
  let completed = null;
  for (const delta of deltas) completed = monitor.sample(delta) ?? completed;
  assert(completed, 'fixed window completes after warmup plus eight valid deltas');
  assertEqual(completed.frameCount, 8, 'window frame count exact');
  assertEqual(completed.warmupExcludedFrames, 4, 'warmup exclusion disclosed');
  assertClose(completed.meanMs, 17, 'mean frame time exact');
  assertClose(completed.p50Ms, 16, 'deterministic nearest-rank-style p50');
  assertClose(completed.p80Ms, 20, 'deterministic p80');
  assertClose(completed.p95Ms, 22, 'deterministic p95');
  assertClose(completed.fps, 1000 / 17, 'fps derived from mean cadence');
  assertEqual(monitor.sample(Number.NaN), null, 'NaN frame delta rejected');
  assertEqual(monitor.sample(0), null, 'zero frame delta rejected');
  assertEqual(monitor.sample(-4), null, 'negative frame delta rejected');
  assertEqual(monitor.snapshot().framesObserved, 12, 'invalid deltas do not count as observed frames');

  assertEqual(perf.formatInteger(1234567), '1,234,567', 'integer formatting deterministic');
  assertEqual(perf.formatInteger(null), 'n/a', 'missing integer truthful');
  assertEqual(perf.formatMilliseconds(16.67), '16.7 ms', 'millisecond formatting');
  assertEqual(perf.formatFps(59.94), '59.9 fps', 'fps formatting');
  assertEqual(perf.formatPerRendererFrame(42.25), '42.3/renderer frame', 'renderer-frame rate formatting');
  assertEqual(perf.formatBinaryBytes(1536), '1.5 KiB', 'binary byte formatting');
  assertEqual(perf.formatBinaryBytes(null), 'n/a', 'missing bytes truthful');
}
checks.push('frame-window-and-formatting');

// --- renderer.info projection and telemetry reset semantics --------------------------------------
{
  const projector = perf.createRendererInfoProjector();
  projector.prime({ frame: 10, calls: 0, triangles: 0, points: 0, lines: 0, memory: { geometries: 1, textures: 1 }, programs: [1] });
  const projected = projector.project({ frame: 14, calls: 40, triangles: 200, points: 24, lines: 8, memory: { geometries: 7, textures: 3 }, programs: [1, 2] });
  assert(projected.available, 'numeric renderer.info projection available');
  assertEqual(projected.framesInWindow, 4, 'renderer frame interval exact');
  assertEqual(projected.drawCallsPerFrame, 10, 'draw calls normalized per renderer frame');
  assertEqual(projected.trianglesPerFrame, 50, 'triangles normalized per renderer frame');
  assertEqual(projected.pointsPerFrame, 6, 'points normalized per renderer frame');
  assertEqual(projected.linesPerFrame, 2, 'lines normalized per renderer frame');
  assertEqual(projected.geometries, 7, 'geometry object count projected');
  assertEqual(projected.textures, 3, 'texture object count projected');
  assertEqual(projected.programs, 2, 'program array count projected');
  assert(!('gpuMemoryBytes' in projected) && !('gpuMemory' in projected), 'projection exposes no GPU-memory field');

  const renderer = {
    info: {
      render: { frame: 20, calls: 0, triangles: 0, points: 0, lines: 0 },
      memory: { geometries: 2, textures: 1 },
      programs: [0],
      reset() {
        this.render.calls = 0;
        this.render.triangles = 0;
        this.render.points = 0;
        this.render.lines = 0;
      },
    },
  };
  const telemetryProjector = perf.createRendererInfoProjector();
  let telemetry = perf.primeRendererInfoTelemetry(renderer, telemetryProjector);
  assertEqual(telemetry.renderer, null, 'no renderer metrics before a complete measurement window');
  assertEqual(telemetry.memory.available, false, 'browser memory unavailable until exposed by probe');

  const monitor = new perf.FrameWindowMonitor({ windowFrames: 8, warmupFrames: 0 });
  renderer.info.render.calls = 16;
  renderer.info.render.triangles = 96;
  renderer.info.render.frame = 24;
  let completed = null;
  for (let index = 0; index < 8; index += 1) completed = monitor.sample(16) ?? completed;
  telemetry = perf.sampleRendererInfoTelemetry(
    renderer,
    telemetry,
    telemetryProjector,
    monitor.snapshot(),
    completed,
    () => perf.projectBrowserMemory({ usedJSHeapSize: 1024, totalJSHeapSize: 2048, jsHeapSizeLimit: 4096 }),
  );
  assertEqual(telemetry.frameWindow?.windowIndex, 1, 'telemetry carries completed fixed window');
  assertEqual(telemetry.renderer?.framesInWindow, 4, 'telemetry renderer interval uses monotonic frame counter');
  assertEqual(telemetry.renderer?.drawCallsPerFrame, 4, 'telemetry draw-call interval average exact');
  assertEqual(renderer.info.render.calls, 0, 'renderer counters reset only after completed-window projection');
  assertEqual(telemetry.memory.usedBytes, 1024, 'browser-exposed JS heap used bytes projected');
  assertEqual(telemetry.memory.scope, 'javascriptHeap', 'memory scope explicitly JavaScript heap');
}
checks.push('renderer-info-projection');

// --- Versioned permalink persistence ----------------------------------------------------------------
{
  const defaults = urlState.createDefaultOperatorUrlState();
  assertEqual(urlState.encodeOperatorUrlState(defaults), 's1.e30', 'default state keeps exact compact s1.e30 encoding');
  assertEqual(defaults.performanceHud, false, 'performance HUD default off');
  const enabled = {
    ...defaults,
    performanceHud: true,
    layers: { ...defaults.layers },
    filters: { ...defaults.filters, categoryGroups: [...defaults.filters.categoryGroups], severities: [...defaults.filters.severities] },
    panels: { ...defaults.panels },
    playback: { ...defaults.playback },
  };
  const fragment = urlState.encodeOperatorUrlState(enabled);
  assert(fragment && fragment !== 's1.e30', 'enabled HUD persists as additive non-default state');
  const parsed = urlState.parseOperatorUrlState(`#${fragment}`, '');
  assert(parsed.valid, 'HUD permalink payload valid');
  assertEqual(parsed.state.performanceHud, true, 'HUD toggle round-trips exactly');
  const legacy = urlState.parseOperatorUrlState('#s1.e30', '');
  assert(legacy.valid && legacy.state.performanceHud === false, 'older/default links omit HUD and decode off');
  const additive = urlState.parseOperatorUrlState('#s1.eyJwaCI6MSwienoiOjF9', '');
  assert(additive.valid, 'unknown additive keys do not invalidate a recognized HUD payload');
  assertEqual(additive.state.performanceHud, true, 'HUD survives while unknown additive keys are ignored');
}
checks.push('permalink-performance-toggle');

// --- Error boundary/root fallback truthfulness -------------------------------------------------------
{
  const boundary = isolation.globeErrorBoundaryStateAfterError(new Error('shader\nexploded\u0007'));
  assertEqual(boundary.failed, true, 'boundary records failure');
  assertEqual(boundary.failure.kind, 'runtime-error', 'boundary failure is root runtime domain');
  assert(!boundary.failure.message.includes('\n') && !boundary.failure.message.includes('\u0007'), 'boundary message sanitized');
  const unavailable = isolation.globeFallbackCopy(isolation.createGlobeRootFailure('webgl-unavailable'));
  const initialization = isolation.globeFallbackCopy(isolation.createGlobeRootFailure('initialization-error', new Error('constructor failed')));
  assert(unavailable.title.includes('Non-WebGL'), 'unavailable fallback truthful');
  assert(initialization.eyebrow.includes('initialization'), 'initialization failure stated');
  assert(initialization.detail.includes('not the failed GPU globe'), 'fallback never impersonates GPU globe');
  assert(!/recovered gpu globe|gpu globe recovered/i.test(`${unavailable.detail} ${initialization.detail}`), 'fallback makes no false GPU recovery claim');
}
checks.push('root-fallback-logic');

// --- Layer isolation state, accounting, idempotent recovery, and guarded application -------------------
{
  const preparation = isolation.createLayerErrorState({
    layerId: 'internetOutages',
    registryLayerId: 'measurementReferences',
    label: 'Internet outage marker preparation',
    primitive: 'points',
    stage: 'data-preparation',
    error: new Error('bad marker\u0000shape'),
    deactivated: true,
  });
  const shared = isolation.createLayerErrorState({
    layerId: 'sharedPaths',
    registryLayerId: null,
    label: 'Shared paths primitive batch',
    primitive: 'paths',
    stage: 'shared-primitive-application',
    error: 'digest failed',
    deactivated: true,
    sharedFailureDomain: true,
  });
  assertEqual(preparation.key, 'internetOutages:data-preparation', 'layer error key stable');
  assert(!preparation.message.includes('\u0000'), 'layer error message sanitized');
  assert(shared.recovery.includes('not per-layer WebGL fault isolation'), 'shared recovery states fault-domain limit');

  let errors = isolation.upsertLayerError([], preparation);
  errors = isolation.upsertLayerError(errors, shared);
  const duplicate = isolation.upsertLayerError(errors, preparation);
  assertEqual(duplicate.length, 2, 'upsert is idempotent by key');
  const replacement = isolation.upsertLayerError(errors, { ...preparation, message: 'replacement' });
  assertEqual(replacement.length, 2, 'replacement does not duplicate key');
  assertEqual(replacement.find((error) => error.key === preparation.key)?.message, 'replacement', 'replacement updates message');
  errors = isolation.removeLayerError(errors, preparation.key);
  assertEqual(errors.length, 1, 'successful retry removes only recovered key');
  const merged = isolation.mergeLayerErrorCollections([preparation], errors, []);
  assertEqual(merged.length, 2, 'collections merge deterministically');
  const summary = isolation.summarizeLayerErrorIsolation(merged);
  assertEqual(summary.totalErrors, 2, 'summary total exact');
  assertEqual(summary.dataPreparationErrors, 1, 'data preparation count exact');
  assertEqual(summary.sharedPrimitiveApplicationErrors, 1, 'shared application count exact');
  assertEqual(summary.sharedFailureDomainErrors, 1, 'shared-domain count exact');
  assertEqual(summary.deactivatedLayerCount, 2, 'deactivated layer ids counted distinctly');

  const account = rendering.accountWithLayerIsolation({ total: 10, rendered: 7, omitted: 3 }, true, preparation);
  assertEqual(account.layerDeactivated, true, 'account marked deactivated');
  assertEqual(account.layerErrorStage, 'data-preparation', 'account carries error stage');
  const accounts = Object.fromEntries(rendering.RENDER_ACCOUNT_KEYS.map((key) => [key, { total: 2, rendered: 1, omitted: 1, layerEnabled: true }]));
  accounts.internetOutages = account;
  const totals = rendering.summarizeRenderAccounts(accounts);
  assertEqual(totals.renderedTotal, rendering.RENDER_ACCOUNT_KEYS.length - 1, 'deactivated layer excluded from rendered totals');
  assertEqual(totals.omittedTotal, rendering.RENDER_ACCOUNT_KEYS.length - 1, 'deactivated layer excluded from omission totals');

  const target = {
    values: null,
    dataMethod(value) {
      if (value === 'bad') throw new Error('bad digest');
      this.values = value;
      return this;
    },
    clearMethod(value) {
      this.values = value;
      return this;
    },
  };
  let successes = 0;
  const failures = [];
  const guarded = isolation.guardObjectMethods(target, {
    dataMethod: 'dataMethod',
    clearMethod: 'clearMethod',
    onSuccess: () => { successes += 1; },
    onFailure: (error) => failures.push(error),
  });
  guarded.dataMethod('ok');
  assertEqual(target.values, 'ok', 'successful guarded application mutates target');
  assertEqual(successes, 1, 'success callback once');
  guarded.dataMethod('bad');
  assertEqual(failures.length, 1, 'failure callback records synchronous error');
  assert(Array.isArray(target.values) && target.values.length === 0, 'failed primitive batch cleared');
  guarded.dataMethod('recovered');
  assertEqual(target.values, 'recovered', 'next input generation can recover');
  assertEqual(successes, 2, 'recovery success observable');

  const chained = {
    values: null,
    dataMethod(value) {
      this.values = value;
      return this;
    },
    accessor() {
      throw new Error('accessor failed');
    },
    clearMethod(value) {
      this.values = value;
      return this;
    },
  };
  const chainedFailures = [];
  const guardedChain = isolation.guardObjectMethods(chained, {
    dataMethod: 'dataMethod',
    clearMethod: 'clearMethod',
    onSuccess: () => undefined,
    onFailure: (error) => chainedFailures.push(error),
  });
  guardedChain.dataMethod('chain-input').accessor();
  assertEqual(chainedFailures.length, 1, 'proxy remains guarded across chainable accessors');
  assert(Array.isArray(chained.values) && chained.values.length === 0, 'accessor failure clears primitive batch');

  const uncleanable = {
    dataMethod() { throw new Error('application failed'); },
    clearMethod() { throw new Error('clear failed'); },
  };
  const uncleanableFailures = [];
  isolation.guardObjectMethods(uncleanable, {
    dataMethod: 'dataMethod',
    clearMethod: 'clearMethod',
    onSuccess: () => undefined,
    onFailure: (error, cleanupError) => uncleanableFailures.push([error, cleanupError]),
  }).dataMethod();
  assertEqual(uncleanableFailures.length, 1, 'cleanup failure reported once');
  assert(uncleanableFailures[0][1] instanceof Error, 'cleanup failure is separately observable for root escalation');
}
checks.push('layer-error-isolation');

// --- No fake GPU-memory claims ------------------------------------------------------------------------
{
  const hudSource = fs.readFileSync(path.join(frontendDir, 'src', 'components', 'godseye', 'PerformanceHud.tsx'), 'utf8');
  const performanceSource = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'globePerformance.ts'), 'utf8');
  const combined = `${hudSource}\n${performanceSource}`;
  assert(hudSource.includes('not portably exposed · no estimate shown'), 'HUD explicitly discloses no portable GPU-memory estimate');
  assert(hudSource.includes('JS heap'), 'HUD labels browser memory as JS heap');
  assert(!/gpuMemory(?:Bytes|Used|Total|Limit)?/i.test(combined), 'no GPU-memory metric field exists');
  assert(!/gpu[^\n]{0,80}(?:GiB|MiB|KiB|\d+\s?B)\b/i.test(combined), 'no byte-denominated GPU-memory claim exists');
  assert(!/estimated gpu|vram usage|video memory usage/i.test(combined), 'no VRAM/video-memory estimate language exists');
  assert(performanceSource.includes('WebGL exposes no portable GPU-memory counter'), 'performance module documents the measurement limitation');
}
checks.push('no-fake-gpu-memory-claims');

try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* best-effort temp cleanup */ }
console.log(JSON.stringify({ ok: true, checks: checks.join('/') }));
