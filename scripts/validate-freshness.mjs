#!/usr/bin/env node
/**
 * Deterministic no-network validation harness for catalog batch 21 freshness semantics.
 *
 * The harness transpiles frontend/src/lib/freshness.ts with the repository-pinned
 * TypeScript compiler and tests exact boundary behavior with fixed clocks. It covers
 * timestamp/TLE parsing, formatting, aging/stale/expiry classification, transport
 * hard-expiry accounting, launch/outage temporal semantics, visual decay, canonical
 * registry threshold drift, and the central no-fabrication invariants.
 */
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import os from 'os';
import assert from 'assert';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'freshness-harness-'));
const sourcePath = path.join(frontendDir, 'src', 'lib', 'freshness.ts');
const transpiled = typescript.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: {
    target: typescript.ScriptTarget.ES2020,
    module: typescript.ModuleKind.ES2020,
    isolatedModules: true,
  },
  fileName: 'freshness.ts',
}).outputText;
const modulePath = path.join(tempDir, 'freshness.mjs');
fs.writeFileSync(modulePath, transpiled);
const freshness = await import(`file://${modulePath.replace(/\\/g, '/')}`);

const {
  DOMAIN_FRESHNESS_POLICIES,
  HOUR_SECONDS,
  DAY_SECONDS,
  assessLaunchSchedule,
  assessOutageWindow,
  assessTleFreshness,
  classifyTimestamp,
  classifyTransportRecords,
  colorWithFreshness,
  formatAgeCompact,
  formatAgeLong,
  formatDurationCompact,
  freshnessAssessmentLine,
  freshnessVisualTreatment,
  naturalEventFreshnessPolicy,
  parseTimestampMs,
  parseTleEpochMs,
  transportSummaryText,
  worstFreshnessState,
} = freshness;

let passed = 0;
let failed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const NOW = Date.UTC(2026, 0, 10, 12, 0, 0); // 2026-01-10T12:00:00Z
const iso = (ms) => new Date(ms).toISOString();
const testPolicy = {
  warnAfterSeconds: 600,
  staleAfterSeconds: 3600,
  expireAfterSeconds: 7200,
  futureToleranceSeconds: 300,
  timestampBasis: 'harness timestamp',
  recordTimeMeaning: 'harness observation time',
  disposalSemantics: 'expired positions are withheld and counted',
};

console.log('\nscenario 1: timestamp parsing accepts documented forms and rejects hostile ambiguity');
{
  assert.strictEqual(parseTimestampMs('2026-01-10T11:59:00Z'), NOW - 60_000);
  assert.strictEqual(parseTimestampMs('2026-01-10'), Date.UTC(2026, 0, 10));
  assert.strictEqual(parseTimestampMs('20260110T115900Z'), NOW - 60_000);
  assert.strictEqual(parseTimestampMs(1_768_038_840), 1_768_038_840_000);
  assert.strictEqual(parseTimestampMs('1768038840'), 1_768_038_840_000);
  assert.strictEqual(parseTimestampMs(1_768_038_840_000), 1_768_038_840_000);
  assert.strictEqual(parseTimestampMs('1768038840000'), 1_768_038_840_000);
  check('ISO, date-only, GDELT compact, and Unix timestamps parse exactly', true);

  const rejected = [
    null,
    undefined,
    '',
    'not-a-time',
    '20261129',
    '2026-02-30T00:00:00Z',
    '20260230T000000Z',
    '2026-01-10T25:00:00Z',
    {},
    [],
    NaN,
    -1,
  ];
  check('missing, malformed, impossible, and ambiguous timestamps return null', rejected.every((value) => parseTimestampMs(value) === null), rejected.map((value) => `${String(value)}=${parseTimestampMs(value)}`).join(','));
}

console.log('\nscenario 2: packed TLE epoch parsing is exact and validates day-of-year');
{
  assert.strictEqual(parseTleEpochMs('26001.5'), Date.UTC(2026, 0, 1, 12));
  assert.strictEqual(parseTleEpochMs('99365.99999999'), Date.UTC(1999, 11, 31, 23, 59, 59, 999));
  assert.strictEqual(parseTleEpochMs('00001.0'), Date.UTC(2000, 0, 1));
  assert.strictEqual(parseTleEpochMs('56001.0'), Date.UTC(2056, 0, 1));
  assert.strictEqual(parseTleEpochMs('57001.0'), Date.UTC(1957, 0, 1));
  const line1 = '1 25544U 98067A   26001.50000000  .00002182  00000-0  40868-4 0  9992';
  assert.strictEqual(parseTleEpochMs(line1), Date.UTC(2026, 0, 1, 12));
  check('TLE epoch fields and two-digit-year pivot parse exactly', true);
  check('leap-year day 366 is accepted', parseTleEpochMs('24366.0') === Date.UTC(2024, 11, 31));
  check('invalid TLE days and malformed epochs return null', ['26000.0', '25367.0', '24367.0', 'abcd', '2601', null].every((value) => parseTleEpochMs(value) === null));
}

console.log('\nscenario 3: deterministic compact and long age formatting');
{
  assert.strictEqual(formatDurationCompact(0), '0s');
  assert.strictEqual(formatDurationCompact(59), '59s');
  assert.strictEqual(formatDurationCompact(60), '1m');
  assert.strictEqual(formatDurationCompact(3599), '59m');
  assert.strictEqual(formatDurationCompact(3600), '1h');
  assert.strictEqual(formatDurationCompact(5400), '1h 30m');
  assert.strictEqual(formatDurationCompact(86400), '1d');
  assert.strictEqual(formatDurationCompact(90000), '1d 1h');
  assert.strictEqual(formatAgeCompact(null), 'age unknown');
  assert.strictEqual(formatAgeLong(1), '1 second');
  assert.strictEqual(formatAgeLong(3660), '1 hour 1 minute');
  assert.strictEqual(formatAgeLong(172800), '2 days');
  check('age formatting is deterministic and does not fabricate precision', true);
}

console.log('\nscenario 4: exact freshness boundary classification and future-timestamp semantics');
{
  const classifyAge = (ageSeconds) => classifyTimestamp({ timestamp: iso(NOW - ageSeconds * 1000), nowMs: NOW, policy: testPolicy }).state;
  assert.strictEqual(classifyAge(599), 'fresh');
  assert.strictEqual(classifyAge(600), 'aging');
  assert.strictEqual(classifyAge(3599), 'aging');
  assert.strictEqual(classifyAge(3600), 'stale');
  assert.strictEqual(classifyAge(7199), 'stale');
  assert.strictEqual(classifyAge(7200), 'expired');
  check('warn/stale/expire boundaries are inclusive and exact', true);

  const toleratedSkew = classifyTimestamp({ timestamp: iso(NOW + 300_000), nowMs: NOW, policy: testPolicy });
  check('clock skew at the tolerance boundary is clamped rather than negative age', toleratedSkew.state === 'fresh' && toleratedSkew.ageSeconds === 0, JSON.stringify(toleratedSkew));
  const future = classifyTimestamp({ timestamp: iso(NOW + 301_000), nowMs: NOW, policy: testPolicy });
  check('materially future timestamps are explicit future state, never negative age', future.state === 'future' && future.ageSeconds === null && future.futureBySeconds === 301, JSON.stringify(future));
  const missing = classifyTimestamp({ timestamp: null, nowMs: NOW, policy: testPolicy });
  const invalid = classifyTimestamp({ timestamp: 'not a timestamp', nowMs: NOW, policy: testPolicy });
  check('missing and malformed timestamps remain unknown-age states', missing.state === 'missing' && invalid.state === 'invalid');
  check('assessment lines expose state without implying freshness', freshnessAssessmentLine(missing, 'contact').includes('missing') && freshnessAssessmentLine(future, 'contact').includes('future'));
}

console.log('\nscenario 5: transport hard expiry is disclosed and missing timestamps are not dropped');
{
  const rows = [
    { id: 'fresh', t: iso(NOW - 10_000) },
    { id: 'aging', t: iso(NOW - 600_000) },
    { id: 'stale', t: iso(NOW - 3_600_000) },
    { id: 'expired', t: iso(NOW - 7_200_000) },
    { id: 'missing', t: null },
    { id: 'invalid', t: 'bad' },
    { id: 'future', t: iso(NOW + 301_000) },
  ];
  const result = classifyTransportRecords(rows, (row) => row.t, testPolicy, NOW, 'contact');
  assert.deepStrictEqual({
    total: result.summary.total,
    fresh: result.summary.fresh,
    aging: result.summary.aging,
    stale: result.summary.stale,
    expired: result.summary.expired,
    missing: result.summary.missing,
    invalid: result.summary.invalid,
    future: result.summary.future,
    renderable: result.summary.renderable,
    withheldExpired: result.summary.withheldExpired,
    trackProjectable: result.summary.trackProjectable,
  }, {
    total: 7,
    fresh: 1,
    aging: 1,
    stale: 1,
    expired: 1,
    missing: 1,
    invalid: 1,
    future: 1,
    renderable: 6,
    withheldExpired: 1,
    trackProjectable: 2,
  });
  check('transport summary counts every freshness state exactly', true);
  const expired = result.entries.find((entry) => entry.record.id === 'expired');
  const missing = result.entries.find((entry) => entry.record.id === 'missing');
  const future = result.entries.find((entry) => entry.record.id === 'future');
  check('expired positions are the only transport rows withheld', expired.renderPosition === false && missing.renderPosition === true && future.renderPosition === true);
  check('dead-reckoning projections stop for stale, expired, missing, invalid, and future contacts', entriesProjectableIds(result.entries) === 'fresh,aging');
  check('classifier preserves source object identity rather than fabricating replacement rows', result.entries.every((entry, index) => entry.record === rows[index]));
  const text = transportSummaryText(result.summary);
  check('transport disclosure names rendered, stale, expired-withheld, and unknown-time counts', text.includes('6/7 positions rendered') && text.includes('1 stale last-known') && text.includes('1 expired withheld') && text.includes('2 time unknown'), text);
}
function entriesProjectableIds(entries) {
  return entries.filter((entry) => entry.projectTrack).map((entry) => entry.record.id).join(',');
}

console.log('\nscenario 6: TLE age produces ephemeris caution, never measured-position claims');
{
  const fresh = assessTleFreshness('26010.43750000', NOW); // 2026-01-10T10:30Z
  const aging = assessTleFreshness('26010.20833333', NOW); // about 2026-01-10T05:00Z
  const stale = assessTleFreshness('26009.00000000', NOW); // 2026-01-09T00:00Z
  check('fresh TLE remains propagated-not-measured without elevated caution', fresh.assessment.state === 'fresh' && fresh.propagationCaution === 'none' && fresh.propagationText.includes('propagated, not measured'), JSON.stringify(fresh));
  check('aging TLE elevates propagation caution', aging.assessment.state === 'aging' && aging.propagationCaution === 'elevated', JSON.stringify(aging));
  check('stale TLE is retained with high uncertainty rather than expired', stale.assessment.state === 'stale' && stale.propagationCaution === 'high', JSON.stringify(stale));
  const unknown = assessTleFreshness('bad', NOW);
  check('invalid TLE epoch produces unknown caution and no numeric uncertainty fabrication', unknown.propagationCaution === 'unknown' && !/km|percent|%/.test(unknown.propagationText));
}

console.log('\nscenario 7: launch NET semantics distinguish schedules from outcomes');
{
  const future = assessLaunchSchedule(iso(NOW + 2 * HOUR_SECONDS * 1000), NOW);
  check('future NET is a schedule and not occurrence evidence', future.phase === 'scheduled' && future.inSeconds === 7200 && future.text.includes('not evidence of occurrence'), future.text);
  const past = assessLaunchSchedule(iso(NOW - 90_000), NOW);
  check('passed NET does not infer launch success/failure', past.phase === 'net-passed' && past.passedSeconds === 90 && past.text.includes('outcome not inferred'), past.text);
  check('missing and malformed NETs are explicit unknown/invalid', assessLaunchSchedule(null, NOW).phase === 'unknown' && assessLaunchSchedule('junk', NOW).phase === 'invalid');
}

console.log('\nscenario 8: connectivity windows never claim current outages beyond evidence');
{
  const horizonNow = assessOutageWindow({ from: iso(NOW - HOUR_SECONDS * 1000), until: iso(NOW), untilEqualsQueryHorizon: true, nowMs: NOW });
  check('query-horizon outage is only possibly ongoing within the measured window', horizonNow.phase === 'possibly-ongoing-at-query-horizon' && horizonNow.text.includes('not verified'), horizonNow.text);
  const horizonOld = assessOutageWindow({ until: iso(NOW - 2 * HOUR_SECONDS * 1000), untilEqualsQueryHorizon: true, nowMs: NOW });
  check('old query-horizon outage is not represented as ongoing now', horizonOld.text.includes('not verified as ongoing now'), horizonOld.text);
  const ended = assessOutageWindow({ until: iso(NOW - 2 * HOUR_SECONDS * 1000), untilEqualsQueryHorizon: false, nowMs: NOW });
  check('ended outage window explicitly disclaims current-outage status', ended.phase === 'ended' && ended.text.includes('not a current-outage claim'), ended.text);
  const future = assessOutageWindow({ until: iso(NOW + HOUR_SECONDS * 1000), untilEqualsQueryHorizon: false, nowMs: NOW });
  check('future publisher window is explicit rather than negative age', future.phase === 'window-in-future');
  check('missing outage end is unknown', assessOutageWindow({ until: null, nowMs: NOW }).phase === 'unknown');
}

console.log('\nscenario 9: visual decay is restrained, deterministic, and never hides unknown-time rows');
{
  assert.strictEqual(colorWithFreshness('#ff0000', 'fresh', 0.8), 'rgba(255, 0, 0, 0.8)');
  assert.strictEqual(colorWithFreshness('#ff0000', 'aging', 0.8), 'rgba(231, 6, 6, 0.672)');
  const stale = colorWithFreshness('#ff0000', 'stale', 0.8, 'preserved');
  check('preserved stale rows combine record-age decay with retention decay', stale.endsWith(`${Number((0.8 * 0.58 * 0.78).toFixed(3))})`), stale);
  check('expired visual treatment removes only hard-expired positions', freshnessVisualTreatment('expired').renderPosition === false && freshnessVisualTreatment('missing').renderPosition === true && freshnessVisualTreatment('invalid').renderPosition === true);
  check('unknown freshness remains visible with a mild treatment', freshnessVisualTreatment('unknown').renderPosition === true && freshnessVisualTreatment('unknown').alphaScale > 0.8);
  assert.strictEqual(colorWithFreshness('not-a-color', 'stale'), 'not-a-color');
  check('non-hex colors pass through unchanged', true);
  assert.strictEqual(worstFreshnessState(['fresh', 'aging', 'missing']), 'aging');
  assert.strictEqual(worstFreshnessState([]), 'unknown');
}

console.log('\nscenario 10: frontend policies stay aligned with canonical registry cadences');
{
  const registry = JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts', 'source-registry.json'), 'utf8'));
  const source = (id) => registry.sources.find((entry) => entry.id === id);
  const cadence = (id) => source(id)?.cadence?.freshness;
  const compare = (domain, ids, warn, stale) => {
    const policy = DOMAIN_FRESHNESS_POLICIES[domain];
    return policy.warnAfterSeconds === warn && policy.staleAfterSeconds === stale && ids.every((id) => cadence(id)?.warnAfterSeconds === warn && cadence(id)?.staleAfterSeconds === stale);
  };
  check('military/civil aviation thresholds match registry live-position cadence', compare('military-aviation', ['adsb-lol-military'], 1800, 7200) && compare('civil-aviation', ['opensky-network'], 1800, 7200));
  check('AIS, TLE, launch, GNSS, outage, media, and humanitarian thresholds match registry cadences', compare('ais-vessel', ['digitraffic-ais', 'aisstream-global'], 1800, 7200)
    && compare('satellite-tle', ['celestrak-gp'], 10800, 28800)
    && compare('space-launch', ['launch-library-2'], 43200, 259200)
    && compare('gps-interference', ['gpsjam-daily-h3'], 108000, 259200)
    && compare('connectivity-outage', ['ioda-outages'], 3600, 21600)
    && compare('media-attention', ['gdelt-gkg', 'gdelt-doc'], 2700, 10800)
    && compare('humanitarian-context', ['reliefweb-api'], 7200, 43200));
  const noaa = naturalEventFreshnessPolicy('noaa-test');
  const usgs = naturalEventFreshnessPolicy('usgs-test');
  const eonet = naturalEventFreshnessPolicy('EONET_test');
  check('mixed environmental feed uses source-family-specific registry thresholds', noaa.warnAfterSeconds === 1800 && noaa.staleAfterSeconds === 7200 && usgs.warnAfterSeconds === 3600 && usgs.staleAfterSeconds === DAY_SECONDS && eonet.warnAfterSeconds === 7200 && eonet.staleAfterSeconds === DAY_SECONDS);
  check('transport hard-expiry lifetimes are explicit policy extensions beyond registry staleness', DOMAIN_FRESHNESS_POLICIES['military-aviation'].expireAfterSeconds === 21600 && DOMAIN_FRESHNESS_POLICIES['ais-vessel'].expireAfterSeconds === 86400);
}

console.log('\nscenario 11: repeat evaluation is byte deterministic and no-fabrication invariants hold');
{
  const input = { timestamp: iso(NOW - 3700_000), nowMs: NOW, policy: testPolicy, timeLabel: 'contact' };
  const first = classifyTimestamp(input);
  const second = classifyTimestamp(input);
  check('classification is byte deterministic for a fixed clock', JSON.stringify(first) === JSON.stringify(second));
  check('missing timestamps are neither fresh nor stale', !['fresh', 'stale'].includes(classifyTimestamp({ timestamp: null, nowMs: NOW, policy: testPolicy }).state));
  check('malformed timestamps are neither fresh nor stale', !['fresh', 'stale'].includes(classifyTimestamp({ timestamp: 'garbage', nowMs: NOW, policy: testPolicy }).state));
  check('future timestamps are neither fresh nor stale', !['fresh', 'stale'].includes(classifyTimestamp({ timestamp: iso(NOW + DAY_SECONDS * 1000), nowMs: NOW, policy: testPolicy }).state));
  check('policies document what their record time means and how disposal works', Object.values(DOMAIN_FRESHNESS_POLICIES).every((policy) => policy.recordTimeMeaning.length > 10 && policy.disposalSemantics.length > 10));
}

fs.rmSync(tempDir, { recursive: true, force: true });
console.log(`\nfreshness validation: ${passed} passed, ${failed} failed`);
if (failed) {
  console.error('failures:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
