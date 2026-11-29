#!/usr/bin/env node
/**
 * Deterministic validation harness for catalog batch 24 (unified evidence/confidence
 * and verification-state taxonomy).
 *
 * Validates state semantics, factor transparency, contradiction/missing-provenance
 * penalties, explicit correction/retraction lifecycle gates, conservative transition
 * rules, registry provenance enrichment, contextual non-corroboration guardrails,
 * export schema fields, deterministic repeatability, and no-overclaiming language.
 */
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import fs from 'fs';
import os from 'os';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'confidence-taxonomy-'));

function transpileModule(tsPath, outName, rewriteMap = {}) {
  const source = fs.readFileSync(tsPath, 'utf8');
  const output = typescript.transpileModule(source, {
    compilerOptions: {
      target: typescript.ScriptTarget.ES2020,
      module: typescript.ModuleKind.ES2020,
      isolatedModules: true,
    },
    fileName: path.basename(tsPath),
  }).outputText;
  let rewritten = output;
  for (const [specifier, replacement] of Object.entries(rewriteMap)) {
    rewritten = rewritten.split(`"${specifier}"`).join(`"${replacement}"`);
    rewritten = rewritten.split(`'${specifier}'`).join(`'${replacement}'`);
  }
  const outPath = path.join(tempDir, outName);
  fs.writeFileSync(outPath, rewritten);
  return outPath;
}

const incidentTimePath = transpileModule(path.join(frontendDir, 'src', 'lib', 'incidentTime.ts'), 'incidentTime.mjs');
const spatialPrecisionPath = transpileModule(path.join(frontendDir, 'src', 'lib', 'spatialPrecision.ts'), 'spatialPrecision.mjs');
const evidencePath = transpileModule(
  path.join(frontendDir, 'src', 'lib', 'evidenceConfidence.ts'),
  'evidenceConfidence.mjs',
  {
    '@/lib/incidentTime': './incidentTime.mjs',
    '@/lib/spatialPrecision': './spatialPrecision.mjs',
  },
);
transpileModule(path.join(frontendDir, 'src', 'lib', 'operatorUrlState.ts'), 'operatorUrlState.mjs');
const exportPath = transpileModule(
  path.join(frontendDir, 'src', 'lib', 'analystExport.ts'),
  'analystExport.mjs',
  {
    '@/lib/operatorUrlState': './operatorUrlState.mjs',
    '@/lib/spatialPrecision': './spatialPrecision.mjs',
    '@/lib/evidenceConfidence': './evidenceConfidence.mjs',
  },
);

const evidence = await import(pathToFileURL(evidencePath).href);
const analystExport = await import(pathToFileURL(exportPath).href);

const {
  UNIFIED_EVIDENCE_TAXONOMY_VERSION,
  UNIFIED_INCIDENT_CONTEXT_EXCLUSION,
  VERIFICATION_STATE_META,
  assessIncidentEvidence,
  findOverclaimingLanguage,
  validateVerificationTransition,
  verificationContextForIncident,
  withUnifiedEvidenceAssessments,
} = evidence;
const { INCIDENT_CSV_HEADER, buildIncidentCsv, incidentCsvRow, projectIncidentForExport } = analystExport;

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

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);
const HOUR = 36e5;
let fixtureSeq = 0;

function membership(confidence = 'single-source', independentFamilyCount = 1, memberCount = 1) {
  return {
    clusterId: `inc:fixture-${fixtureSeq}`,
    canonicalEventId: `fixture-${fixtureSeq}`,
    isCanonical: true,
    correlationScore: 1,
    confidence,
    memberCount,
    independentFamilyCount,
    rationale: ['fixture membership'],
  };
}

function makeEvent(overrides = {}) {
  fixtureSeq += 1;
  const id = overrides.id || `fixture-${fixtureSeq}`;
  return {
    id,
    lat: 49.0,
    lng: 32.0,
    precision: 1,
    severity: 'high',
    category: 'airstrike',
    categoryGroup: 'kinetic',
    date: '2026-11-26',
    occurredAt: NOW - 2 * HOUR,
    updatedAt: NOW - HOUR,
    killed: 2,
    countedCasualties: 2,
    displaced: 0,
    country: 'Ukraine',
    conflict: 'Russia-Ukraine War',
    theater: 'russia-ukraine-war',
    region: 'Europe',
    title: `Fixture incident ${id}`,
    detail: null,
    verified: false,
    sourceName: 'Fixture source',
    sourceUrl: 'https://example.test/report',
    sources: [{ name: 'Fixture source', url: 'https://example.test/report' }],
    intensity: 0.5,
    sourceFamily: 'warheatmap',
    incident: membership(),
    ...overrides,
  };
}

function contradiction(summary = 'fatalities differ materially across retained reports') {
  return {
    kind: 'fatalities',
    summary,
    memberEventIds: ['fixture-a', 'fixture-b'],
  };
}

function registryFixture() {
  const source = {
    sourceId: 'warheatmap-events',
    displayName: 'WarHeatMap.app public events feed',
    owner: 'WarHeatMap',
    endpointUrls: ['https://warheatmap.app/functions/eventsLite'],
    documentationUrl: null,
    connectorVersion: 'fixture',
    authenticationMode: 'none',
    authenticationRequired: false,
    browserMode: 'direct',
    cors: 'enabled',
    runtimeFetchAllowed: true,
    license: { status: 'open-license', name: 'CC BY 4.0', termsUrl: null, evidenceUrl: null, note: 'fixture' },
    attribution: { requirement: 'required', text: 'WarHeatMap CC BY 4.0', evidenceUrl: null, note: 'fixture' },
    redistribution: { status: 'open', publicStaticRisk: 'low', bulkPublicExport: 'permitted', constraints: [], note: 'fixture' },
    cadence: { publisherCadence: 'minutes', freshness: { warnAfterSeconds: 900, staleAfterSeconds: 3600, timestampBasis: 'retrieval', note: 'fixture' } },
    confidence: {
      authority: 'independent-osint-aggregator',
      verification: 'publisher-curated event records with citations; verification state is not independently re-verified here',
      coverage: 'publisher-selected global coverage; absence is not absence',
      automation: 'mixed editorial curation and automation',
      caveats: ['location precision can be coarse'],
    },
    retrieval: { status: 'ok', detail: null, retrievedAt: new Date(NOW).toISOString(), recordCount: 1 },
  };
  return {
    schemaVersion: 'fixture-ledger',
    governanceVersion: 'fixture',
    registryVersion: 'fixture-registry',
    generatedAt: new Date(NOW).toISOString(),
    legalPosition: 'fixture',
    collections: {
      conflict: {
        collection: 'conflict',
        artifact: 'fixture.json',
        jsonPointer: '/events',
        recordCount: 1,
        sourceIds: [source.sourceId],
        sources: [source],
        retrievalState: 'ok',
        retrievedAt: new Date(NOW).toISOString(),
        freshness: { state: 'current', ageSeconds: 60, basis: 'fixture', warnAfterSeconds: 900, staleAfterSeconds: 3600 },
        dataVintage: { newestRecordTimestamp: null, timestampedRecordCount: 0, note: 'fixture' },
        normalizationSha256: 'fixture',
        provenanceSha256: 'fixture',
      },
    },
    summary: {},
  };
}

console.log('\nstate semantics and transparent evidence factors');
{
  const corroboratedEvent = makeEvent({
    id: 'corroborated',
    incident: membership('corroborated', 2, 2),
    evidence: {
      clusterId: 'inc:corroborated', canonicalEventId: 'corroborated', algorithmVersion: 'incident-correlation-v1',
      confidence: 'corroborated', confidenceReason: 'fixture corroborated', sourceFamilies: ['warheatmap', 'ucdp'],
      independentFamilyCount: 2, memberCount: 2, contradictions: [], members: [],
    },
  });
  const corroborated = assessIncidentEvidence(corroboratedEvent, { nowMs: NOW });
  check('taxonomy version is explicit', corroborated.taxonomyVersion === UNIFIED_EVIDENCE_TAXONOMY_VERSION && corroborated.schemaVersion === UNIFIED_EVIDENCE_TAXONOMY_VERSION);
  check('two independent families produce corroborated state', corroborated.state === 'corroborated', corroborated.state);
  check('corroborated primary reason names independent families', corroborated.reasons[0].includes('independent source families'));
  check('all seven transparent factor keys are present', ['independence', 'corroboration', 'source-authority', 'freshness', 'spatial-precision', 'temporal-precision', 'methodology'].every((key) => corroborated.factors.some((factor) => factor.key === key)));
  check('every factor carries exact score bounds and rationale', corroborated.factors.every((factor) => factor.score >= 0 && factor.score <= factor.maxScore && factor.rationale.length > 30));
  check('evidence-support total is bounded arithmetic', corroborated.supportScore >= 0 && corroborated.supportScore <= 100 && corroborated.reasons.some((line) => line.includes('not a probability')));

  const singleton = assessIncidentEvidence(makeEvent({ id: 'singleton', verified: true }), { nowMs: NOW });
  check('publisher verified flag does not become corroboration or authoritative confirmation', singleton.state === 'single-source', singleton.state);
  check('singleton corroboration factor is zero without dismissal language', singleton.factors.find((factor) => factor.key === 'corroboration')?.score === 0 && singleton.factors.find((factor) => factor.key === 'corroboration')?.rationale.includes('not a dismissal'));
  check('publisher flag is preserved only as provenance', singleton.provenance.publisherVerifiedFlag === true && singleton.methodologyFactor === undefined);
  check('methodology rationale qualifies publisher flag', singleton.factors.find((factor) => factor.key === 'methodology')?.rationale.includes('no independent-confirmation points'));
  const unflagged = assessIncidentEvidence(makeEvent({ id: 'singleton-unflagged', verified: false }), { nowMs: NOW });
  check('publisher verified flag contributes zero independent-confirmation points', singleton.factors.find((factor) => factor.key === 'methodology')?.score === unflagged.factors.find((factor) => factor.key === 'methodology')?.score);

  const missing = assessIncidentEvidence(makeEvent({ id: 'missing-provenance', sourceFamily: 'unknown', sourceName: null, sourceUrl: null, sources: [], ucdp: undefined, acled: undefined }), { nowMs: NOW });
  check('missing provenance is unconfirmed', missing.state === 'unconfirmed', missing.state);
  check('missing provenance receives explicit penalty', missing.penalties.some((penalty) => penalty.key === 'missing-provenance' && penalty.points === 12));
  check('missing provenance reasons do not assert non-occurrence', missing.limitations.some((line) => line.includes('not evidence that the incident did not occur')));
  check('unknown-family independence and authority contribute zero, not guessed baseline', missing.factors.find((factor) => factor.key === 'independence')?.score === 0 && missing.factors.find((factor) => factor.key === 'source-authority')?.score === 0);

  const inferred = assessIncidentEvidence(makeEvent({ id: 'inferred', incident: membership('inferred', 1, 2) }), { nowMs: NOW });
  check('same-family algorithmic grouping is inferred', inferred.state === 'inferred', inferred.state);
  check('inferred grouping has zero independent corroboration', inferred.factors.find((factor) => factor.key === 'corroboration')?.score === 0);

  const contested = assessIncidentEvidence(makeEvent({
    id: 'contested',
    incident: membership('contested', 2, 2),
    evidence: {
      clusterId: 'inc:contested', canonicalEventId: 'contested', algorithmVersion: 'incident-correlation-v1',
      confidence: 'contested', confidenceReason: 'fixture contradiction', sourceFamilies: ['warheatmap', 'ucdp'],
      independentFamilyCount: 2, memberCount: 2, contradictions: [contradiction()], members: [],
    },
  }), { nowMs: NOW });
  check('material contradiction produces contested state', contested.state === 'contested', contested.state);
  check('contradiction penalty is explicit', contested.penalties.some((penalty) => penalty.key === 'contradiction' && penalty.points === 12));
  check('contested corroboration factor explains why it is zero', contested.factors.find((factor) => factor.key === 'corroboration')?.rationale.includes('prevent consistent corroboration'));
}

console.log('\nauthoritative, lifecycle, malformed, freshness, precision, and registry behavior');
{
  const finalUcdp = makeEvent({
    id: 'ucdp-final', sourceFamily: 'ucdp', sourceName: 'UCDP',
    ucdp: { dataset_version: '25.1', dataset_release: 'GED final', code_status: 'Clear', number_of_sources: 2, low: 1, best: 2, high: 3, where_prec: 1, date_prec: 1 },
  });
  const authoritative = assessIncidentEvidence(finalUcdp, { nowMs: NOW });
  check('final clear UCDP row is confirmed-authoritative', authoritative.state === 'confirmed-authoritative', authoritative.state);
  check('authoritative label is not absolute proof', authoritative.stateLabel === 'Authoritative-coded record' && authoritative.reasons[0].includes('not absolute proof'));
  const authoritativeCorrelated = assessIncidentEvidence({
    ...finalUcdp,
    id: 'ucdp-final-correlated',
    incident: membership('corroborated', 2, 2),
    evidence: {
      clusterId: 'inc:ucdp-final-correlated', canonicalEventId: 'ucdp-final-correlated', algorithmVersion: 'incident-correlation-v1',
      confidence: 'corroborated', confidenceReason: 'fixture corroborated', sourceFamilies: ['ucdp', 'acled'],
      independentFamilyCount: 2, memberCount: 2, contradictions: [], members: [],
    },
  }, { nowMs: NOW });
  check('final authoritative coding remains distinct from cross-source corroboration', authoritativeCorrelated.state === 'confirmed-authoritative' && authoritativeCorrelated.factors.find((factor) => factor.key === 'corroboration')?.score > 0);

  const candidate = assessIncidentEvidence(makeEvent({
    id: 'ucdp-candidate', sourceFamily: 'ucdp', sourceName: 'UCDP',
    ucdp: { dataset_version: 'candidate', dataset_release: 'GED Candidate monthly', code_status: 'Clear', number_of_sources: 1, low: 1, best: 1, high: 1, where_prec: 1, date_prec: 1 },
  }), { nowMs: NOW });
  check('preliminary UCDP candidate is not promoted to confirmed-authoritative', candidate.state === 'single-source', candidate.state);

  const corrected = assessIncidentEvidence(makeEvent({ id: 'corrected', verificationLifecycle: { status: 'corrected', note: 'publisher replaced fatality estimate', revisedAt: '2026-11-26T10:00:00Z' } }), { nowMs: NOW });
  const retracted = assessIncidentEvidence(makeEvent({ id: 'retracted', verificationLifecycle: { status: 'retracted', note: 'publisher withdrew the report', revisedAt: '2026-11-26T11:00:00Z' } }), { nowMs: NOW });
  check('explicit correction metadata enters corrected state', corrected.state === 'corrected');
  check('explicit retraction metadata enters retracted state', retracted.state === 'retracted');
  const contradictoryOnly = assessIncidentEvidence(makeEvent({ id: 'contradictory-only', incident: membership('contested', 2, 2), evidence: { clusterId: 'x', canonicalEventId: 'x', algorithmVersion: 'x', confidence: 'contested', confidenceReason: 'x', sourceFamilies: ['warheatmap', 'ucdp'], independentFamilyCount: 2, memberCount: 2, contradictions: [contradiction()], members: [] } }), { nowMs: NOW });
  check('disagreement alone never fabricates correction/retraction', contradictoryOnly.state !== 'corrected' && contradictoryOnly.state !== 'retracted');

  const malformed = assessIncidentEvidence(makeEvent({ id: 'malformed', title: '' }), { nowMs: NOW });
  check('malformed essential metadata is unknown', malformed.state === 'unknown', malformed.state);

  const noClock = assessIncidentEvidence(makeEvent({ id: 'no-clock' }));
  check('missing evaluation clock contributes zero freshness', noClock.factors.find((factor) => factor.key === 'freshness')?.score === 0 && noClock.factors.find((factor) => factor.key === 'freshness')?.evidencePresent === false);
  const future = assessIncidentEvidence(makeEvent({ id: 'future-update', updatedAt: NOW + 2 * HOUR }), { nowMs: NOW });
  check('future update timestamp is invalid not negative-age fresh', future.factors.find((factor) => factor.key === 'freshness')?.score === 0 && future.penalties.some((penalty) => penalty.key === 'invalid-temporal-metadata'));

  const point = assessIncidentEvidence(makeEvent({ id: 'point-precision', sourceFamily: 'ucdp', precision: null, ucdp: { dataset_version: 'x', dataset_release: 'GED Candidate', code_status: 'Clear', where_prec: 1, date_prec: 1, low: 0, best: 0, high: 0 } }), { nowMs: NOW });
  const country = assessIncidentEvidence(makeEvent({ id: 'country-precision', sourceFamily: 'ucdp', precision: null, ucdp: { dataset_version: 'x', dataset_release: 'GED Candidate', code_status: 'Clear', where_prec: 6, date_prec: 1, low: 0, best: 0, high: 0 } }), { nowMs: NOW });
  check('country/reference precision scores materially below point precision', (country.factors.find((factor) => factor.key === 'spatial-precision')?.score ?? 99) < (point.factors.find((factor) => factor.key === 'spatial-precision')?.score ?? 0));

  const registry = registryFixture();
  const governed = assessIncidentEvidence(makeEvent({ id: 'governed' }), { nowMs: NOW, sourceGovernanceLedger: registry });
  check('source registry provenance is included when present', governed.provenance.registry?.sourceId === 'warheatmap-events' && governed.provenance.registry.authority === 'independent-osint-aggregator');
  check('registry verification/methodology language appears in authority factor', governed.factors.find((factor) => factor.key === 'source-authority')?.rationale.includes('independent-osint-aggregator'));
  const artifactOnlyLedger = {
    ...registry,
    collections: {},
    artifacts: {
      conflictFallback: {
        collection: 'conflictFallback', label: 'conflict fallback', artifactPath: 'data/conflict-fallback.json', present: true,
        sourceIds: ['warheatmap-events'], sources: [registry.collections.conflict.sources[0]],
      },
    },
  };
  const artifactGoverned = assessIncidentEvidence(makeEvent({ id: 'artifact-governed' }), { nowMs: NOW, sourceGovernanceLedger: artifactOnlyLedger });
  check('static-artifact registry entries are found for runtime conflict sources', artifactGoverned.provenance.registry?.sourceId === 'warheatmap-events');
}

console.log('\ncontextual non-corroboration, deterministic stability, convergence separation, and language');
{
  const event = makeEvent({ id: 'context-guard' });
  const assessment = assessIncidentEvidence(event, { nowMs: NOW });
  check('contextual exclusions explicitly reject media/humanitarian corroboration', assessment.contextualExclusions.some((line) => line.includes('GDELT')) && assessment.contextualExclusions.some((line) => line.includes('ReliefWeb')));
  check('transport/outage/environmental proximity cannot verify incidents', assessment.limitations.includes(UNIFIED_INCIDENT_CONTEXT_EXCLUSION));
  const context = verificationContextForIncident(event);
  check('convergence verification context preserves incident state without mutation', context.state === assessment.state && context.note.includes('never raise or lower'));
  check('contextual state exists for non-incident observations', VERIFICATION_STATE_META.contextual.description.includes('never verifies a conflict incident'));

  const repeatA = assessIncidentEvidence(event, { nowMs: NOW });
  const repeatB = assessIncidentEvidence(event, { nowMs: NOW });
  check('assessment is byte-stable for identical inputs', JSON.stringify(repeatA) === JSON.stringify(repeatB));
  const memberEvent = makeEvent({ id: 'embedded-member', sourceFamily: 'acled', sourceName: 'ACLED' });
  const clustered = makeEvent({
    id: 'clustered-canonical',
    incident: membership('corroborated', 2, 2),
    evidence: {
      clusterId: 'inc:clustered-canonical', canonicalEventId: 'clustered-canonical', algorithmVersion: 'incident-correlation-v1',
      confidence: 'corroborated', confidenceReason: 'fixture', sourceFamilies: ['warheatmap', 'acled'], independentFamilyCount: 2, memberCount: 2,
      contradictions: [], members: [{ event: memberEvent, sourceFamily: 'acled', correlationScore: 0.9, rationale: ['fixture member'] }],
    },
  });
  const clusteredAssessed = withUnifiedEvidenceAssessments([clustered], { nowMs: NOW }).events[0];
  check('embedded evidence members receive their own deterministic assessments', clusteredAssessed.evidence?.members[0]?.event.evidenceAssessment?.taxonomyVersion === UNIFIED_EVIDENCE_TAXONOMY_VERSION);
  const batch = withUnifiedEvidenceAssessments([event, makeEvent({ id: 'batch-two', sourceName: null, sourceUrl: null, sources: [] })], { nowMs: NOW });
  check('batch assessment attaches immutable additive objects and exact state counts', batch.events.every((item) => item.evidenceAssessment) && batch.summary.assessedIncidentCount === 2 && Object.values(batch.summary.stateCounts).reduce((sum, count) => sum + count, 0) === 2);

  const allText = [
    ...Object.values(VERIFICATION_STATE_META).flatMap((meta) => [meta.label, meta.shortLabel, meta.description]),
    ...assessment.reasons,
    ...assessment.limitations,
    ...assessment.contextualExclusions,
  ].join('\n');
  check('taxonomy and assessment language contains no unqualified overclaiming', findOverclaimingLanguage(allText).length === 0, findOverclaimingLanguage(allText).join(','));
  check('positive overclaim scan detects verified-incident claims', findOverclaimingLanguage('This is a verified incident and confirmed fact.').length >= 2);
  check('negated cautionary language is not false-flagged', findOverclaimingLanguage('GDELT is media attention, never a verified incident.').length === 0);
}

console.log('\nrevision-state transition validation');
{
  const independentEvidence = [
    { source: 'warheatmap', authority: 'independent', independence: 'independent' },
    { source: 'ucdp', authority: 'authoritative', independence: 'independent' },
  ];
  const validCorroboration = validateVerificationTransition({ from: 'single-source', to: 'corroborated', reason: 'a second independent source family reported consistent evidence', evidence: independentEvidence });
  check('single-source may transition to corroborated with two independent families', validCorroboration.valid === true, validCorroboration.reasons.join(';'));
  const invalidCorroboration = validateVerificationTransition({ from: 'single-source', to: 'corroborated', reason: 'same publisher repeated the report', evidence: [{ source: 'warheatmap', authority: 'independent', independence: 'same-family' }] });
  check('same-family repetition cannot transition to corroborated', invalidCorroboration.valid === false && invalidCorroboration.reasons.some((line) => line.includes('at least two independent')));
  const correction = validateVerificationTransition({ from: 'single-source', to: 'corrected', reason: 'publisher issued an explicit correction', evidence: [{ source: 'warheatmap', lifecycle: 'correction', url: 'https://example.test/correction' }] });
  check('corrected requires and accepts explicit lifecycle evidence', correction.valid === true, correction.reasons.join(';'));
  const badCorrection = validateVerificationTransition({ from: 'single-source', to: 'corrected', reason: 'sources disagree', evidence: [] });
  check('corrected cannot be inferred from disagreement', badCorrection.valid === false);
  const retraction = validateVerificationTransition({ from: 'corroborated', to: 'retracted', reason: 'publisher explicitly retracted the underlying report', evidence: [{ source: 'warheatmap', lifecycle: 'retraction' }] });
  check('retracted requires explicit publisher evidence', retraction.valid === true);
  const terminal = validateVerificationTransition({ from: 'retracted', to: 'single-source', reason: 'attempted reversal', evidence: [{ source: 'warheatmap' }] });
  check('retracted is terminal for the same evidence object', terminal.valid === false && terminal.reasons.some((line) => line.includes('terminal')));
  const promoteContext = validateVerificationTransition({ from: 'contextual', to: 'corroborated', reason: 'media mention aligned nearby', evidence: independentEvidence });
  check('contextual observations cannot be promoted into incident verification', promoteContext.valid === false && promoteContext.reasons.some((line) => line.includes('distinct incident evidence object')));
  const authoritativeTransition = validateVerificationTransition({ from: 'single-source', to: 'confirmed-authoritative', reason: 'final authoritative coding marks record clear', evidence: [{ source: 'ucdp', authority: 'authoritative', independence: 'independent' }] });
  check('confirmed-authoritative requires authoritative evidence and accepts it', authoritativeTransition.valid === true);
  const missingReason = validateVerificationTransition({ from: 'unknown', to: 'single-source', reason: '', evidence: [{ source: 'warheatmap' }] });
  check('bare state flip without a human-readable reason is invalid', missingReason.valid === false && missingReason.reasons.some((line) => line.includes('reason is required')));
}

console.log('\nexport schema compatibility and unified-state serialization');
{
  const event = makeEvent({ id: 'export-fixture', verified: true });
  const assessed = withUnifiedEvidenceAssessments([event], { nowMs: NOW }).events[0];
  const projected = projectIncidentForExport(assessed, false);
  check('export projection includes full unified assessment', projected.evidenceAssessment?.taxonomyVersion === UNIFIED_EVIDENCE_TAXONOMY_VERSION && projected.evidenceAssessment.factors.length === 7);
  check('assessment JSON round-trips without circularity', Boolean(JSON.parse(JSON.stringify(projected.evidenceAssessment))));
  const requiredColumns = ['verification_state', 'verification_state_label', 'evidence_support_score', 'evidence_support_band', 'verification_primary_reason', 'verification_factor_summary', 'verification_penalty_summary', 'verification_taxonomy_version'];
  check('CSV schema append includes unified taxonomy columns', requiredColumns.every((column) => INCIDENT_CSV_HEADER.includes(column)), requiredColumns.filter((column) => !INCIDENT_CSV_HEADER.includes(column)).join(','));
  check('legacy CSV column order is preserved before additive taxonomy columns', INCIDENT_CSV_HEADER.indexOf('verified') < INCIDENT_CSV_HEADER.indexOf('verification_state'));
  const row = incidentCsvRow(projected);
  check('CSV row carries verification state and support score', row.includes('"single-source"') && row.includes(`"${projected.evidenceAssessment.supportScore}"`));
  const csv = buildIncidentCsv([projected], new Date(NOW).toISOString());
  check('CSV artifact retains caveat preamble and taxonomy header', csv.includes('# UNVERIFIED OSINT') && csv.includes('verification_state'));
  check('generated export artifact language avoids truth/certification overclaims', findOverclaimingLanguage(csv).length === 0, findOverclaimingLanguage(csv).join(','));
  check('export projection exposes factor-level rather than opaque scoring', projected.evidenceAssessment.reasons.some((line) => line.includes('independence')) || projected.evidenceAssessment.factors.every((factor) => factor.rationale.length > 0));
}

console.log(`\nconfidence taxonomy validation: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('failures:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
