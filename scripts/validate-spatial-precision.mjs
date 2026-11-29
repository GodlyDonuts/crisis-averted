#!/usr/bin/env node
/**
 * Deterministic no-network validation harness for catalog batch 22:
 * precision-honest cartography and binding visual legends.
 *
 * The harness transpiles the pure spatialPrecision module with the repository-pinned
 * TypeScript compiler, then verifies exact precision classifications, uncertainty geometry,
 * non-incident reference semantics, adaptive culling disclosure, export/inspection fields,
 * ingestion retention of source precision fields, and committed snapshot contract hygiene.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-precision-'));
const sourcePath = path.join(frontendDir, 'src', 'lib', 'spatialPrecision.ts');
const transpiled = typescript.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: {
    target: typescript.ScriptTarget.ES2020,
    module: typescript.ModuleKind.ES2020,
    isolatedModules: true,
  },
  fileName: 'spatialPrecision.ts',
}).outputText;
const modulePath = path.join(tempDir, 'spatialPrecision.mjs');
fs.writeFileSync(modulePath, transpiled);
const spatial = await import(pathToFileURL(modulePath).href);

const {
  EARTH_MEAN_RADIUS_KM,
  INCIDENT_HEATMAP_SPATIAL_WEIGHTS,
  INCIDENT_HEATMAP_WEIGHT_BINDING,
  INCIDENT_RADIUS_BINDING,
  NON_INCIDENT_SPATIAL_SEMANTICS,
  SPATIAL_PRECISION_LEGEND_ENTRIES,
  UCDP_WITHIN_KNOWN_POINT_RADIUS_KM,
  buildIncidentUncertaintyGeometry,
  classifyIncidentSpatialPrecision,
  classifyNaturalEventSpatialPrecision,
  gdeltSpatialAssessment,
  geodesicCirclePoints,
  incidentSpatialExportProjection,
  incidentSpatialSummaryLine,
  iodaSpatialAssessment,
  reliefwebSpatialAssessment,
} = spatial;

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

function ucdpEvent(wherePrec) {
  return {
    precision: wherePrec,
    sourceFamily: 'ucdp',
    ucdp: { where_prec: wherePrec },
  };
}
function acledEvent(geoPrecision) {
  return {
    precision: geoPrecision,
    sourceFamily: 'acled',
    acled: { geo_precision: geoPrecision },
  };
}
function finiteCoordinate(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
function readRepo(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}
function readJson(relativePath) {
  return JSON.parse(readRepo(relativePath));
}
function chunkCollection(domain, key) {
  const chunkPath = path.join(frontendDir, 'public', 'data', 'osint', `${domain}.v1.json`);
  if (!fs.existsSync(chunkPath)) return [];
  const chunk = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
  const value = chunk.collections?.[key];
  return Array.isArray(value) ? value : [];
}

console.log('\nscenario 1: UCDP where_prec classification is exact and never upgrades coarse fixes');
{
  const expected = new Map([
    [1, ['point', 'solid-point', false]],
    [2, ['local-25km', 'solid-uncertainty-ring', true]],
    [3, ['district', 'dashed-symbolic-ring', true]],
    [4, ['province', 'dashed-symbolic-ring', true]],
    [5, ['linear-fuzzy', 'dotted-fuzzy-ring', true]],
    [6, ['country', 'reference-reticle', true]],
    [7, ['offshore-airspace', 'reference-reticle', true]],
  ]);
  for (const [wherePrec, [precisionClass, treatment, requiresGeometry]] of expected) {
    const assessment = classifyIncidentSpatialPrecision(ucdpEvent(wherePrec));
    check(`UCDP where_prec ${wherePrec} maps to ${precisionClass}`, assessment.precisionClass === precisionClass && assessment.geometryTreatment === treatment && assessment.requiresUncertaintyGeometry === requiresGeometry, JSON.stringify(assessment));
    check(`UCDP where_prec ${wherePrec} exposes verbatim source field`, assessment.sourceAuthority === 'ucdp-where-prec' && assessment.sourceField === 'where_prec' && assessment.sourceValue === wherePrec);
  }
  const measured = classifyIncidentSpatialPrecision(ucdpEvent(2));
  check('only where_prec 2 carries a numeric uncertainty radius', measured.uncertaintyRadiusKm === UCDP_WITHIN_KNOWN_POINT_RADIUS_KM && measured.uncertaintyRadiusKm === 25);
  check('administrative, country, offshore, linear, and unknown classes carry no invented measured radius', [3, 4, 5, 6, 7, null, 99].every((value) => classifyIncidentSpatialPrecision(ucdpEvent(value)).uncertaintyRadiusKm === null));
  const invalid = classifyIncidentSpatialPrecision(ucdpEvent(99));
  check('out-of-contract UCDP precision is unknown, never exact', invalid.precisionClass === 'unknown' && invalid.sourceValueMeaning.includes('outside the documented 1-7 contract'));
  const country = classifyIncidentSpatialPrecision(ucdpEvent(6));
  check('country-only meaning explicitly denies incident-origin reading', country.coordinateMeaning.includes('must not be read as the incident origin') && country.caveat.includes('non-footprint'));
}

console.log('\nscenario 2: ACLED geo_precision classification preserves centroid semantics');
{
  const geo1 = classifyIncidentSpatialPrecision(acledEvent(1));
  check('ACLED geo_precision 1 is locality-centroid, not exact point precision', geo1.precisionClass === 'locality-centroid' && geo1.precisionClass !== 'point' && geo1.coordinateMeaning.includes('not a street-level incident origin'));
  check('ACLED geo_precision 2 is district/intermediate representation', classifyIncidentSpatialPrecision(acledEvent(2)).precisionClass === 'district');
  check('ACLED geo_precision 3 is province-level representation', classifyIncidentSpatialPrecision(acledEvent(3)).precisionClass === 'province');
  const invalid = classifyIncidentSpatialPrecision(acledEvent(4));
  check('out-of-contract ACLED precision is unknown, never exact', invalid.precisionClass === 'unknown' && invalid.sourceValueMeaning.includes('outside the documented 1-3 contract'));
  for (const value of [1, 2, 3]) {
    const assessment = classifyIncidentSpatialPrecision(acledEvent(value));
    check(`ACLED geo_precision ${value} exposes verbatim source field`, assessment.sourceAuthority === 'acled-geo-precision' && assessment.sourceField === 'geo_precision' && assessment.sourceValue === value);
  }
}

console.log('\nscenario 3: legacy un-namespaced precision is conservative');
{
  const lowLegacy = classifyIncidentSpatialPrecision({ precision: 1, sourceFamily: 'mapofwars' });
  check('legacy precision 1 is not upgraded into exact-point semantics', lowLegacy.precisionClass === 'unknown' && lowLegacy.sourceValueMeaning.includes('semantics unavailable'));
  const highLegacy = classifyIncidentSpatialPrecision({ precision: 6, sourceFamily: 'mapofwars' });
  check('legacy high precision code is only coarse reference semantics', highLegacy.precisionClass === 'coarse' && highLegacy.geometryTreatment === 'reference-reticle');
  const missing = classifyIncidentSpatialPrecision({ precision: null, sourceFamily: 'unknown' });
  check('missing precision is explicitly unknown', missing.precisionClass === 'unknown' && missing.sourceAuthority === 'unavailable' && missing.sourceValue === null);
  check('unknown precision text does not claim exactness', !incidentSpatialSummaryLine(missing).toLowerCase().includes('exact incident location'));
}

console.log('\nscenario 4: uncertainty geometry is deterministic, measured only when sourced, and cartographically bounded');
{
  const measuredAssessment = classifyIncidentSpatialPrecision(ucdpEvent(2));
  const geometry = buildIncidentUncertaintyGeometry(49.123456, 32.654321, measuredAssessment, 0.009);
  check('where_prec 2 emits one closed measured ring', geometry.length === 1 && geometry[0].kind === 'measured-ring' && geometry[0].radiusKm === 25 && geometry[0].points.length === 65);
  const first = geometry[0].points[0];
  const last = geometry[0].points.at(-1);
  const closureDistance = Math.hypot(first[0] - last[0], first[1] - last[1]);
  check('measured ring closes within floating-point tolerance', closureDistance < 1e-8, String(closureDistance));
  const repeated = buildIncidentUncertaintyGeometry(49.123456, 32.654321, measuredAssessment, 0.009);
  check('uncertainty geometry is byte-deterministic for identical inputs', JSON.stringify(repeated) === JSON.stringify(geometry));
  check('measured ring coordinates are valid globe coordinates', geometry[0].points.every(([lat, lng, altitude]) => finiteCoordinate(lat, lng) && altitude === 0.009));
  const district = buildIncidentUncertaintyGeometry(10, 20, classifyIncidentSpatialPrecision(ucdpEvent(3)), 0.009);
  check('district ring is segmented/dashed and explicitly symbolic', district.length >= 8 && district.every((path) => path.dashed && path.kind === 'symbolic-ring' && path.radiusMeaning.includes('not a footprint')));
  const country = buildIncidentUncertaintyGeometry(10, 20, classifyIncidentSpatialPrecision(ucdpEvent(6)), 0.009);
  check('country-only rendering is reference reticle, not an uncertainty circle', country.length === 12 && country.every((path) => path.kind === 'reference-reticle' && path.radiusKm === null));
  const point = buildIncidentUncertaintyGeometry(10, 20, classifyIncidentSpatialPrecision(ucdpEvent(1)), 0.009);
  check('point-precision incidents emit no false uncertainty geometry', point.length === 0);
  const antimeridian = geodesicCirclePoints(0, 179.9, 100, 0.01, 32);
  check('geodesic circles remain normalized at the antimeridian', antimeridian.every(([, lng]) => lng >= -180 && lng <= 180));
  check('earth radius constant is the documented mean radius used by geometry', EARTH_MEAN_RADIUS_KM === 6371.0088);
}

console.log('\nscenario 5: heat and point channel bindings do not silently mix variables');
{
  const weights = INCIDENT_HEATMAP_SPATIAL_WEIGHTS;
  check('heatmap spatial weights cover every precision class', SPATIAL_PRECISION_LEGEND_ENTRIES.every((entry) => typeof weights[entry.precisionClass] === 'number'));
  check('coarse/admin heat weights are reduced below point/local fixes', weights.country < weights.district && weights.province < weights.district && weights.point === 1 && weights['local-25km'] === 1);
  check('heatmap binding discloses exact formula and all spatial weights', INCIDENT_HEATMAP_WEIGHT_BINDING.includes('0.22 + intensity') && INCIDENT_HEATMAP_WEIGHT_BINDING.includes('country/offshore 0.15') && INCIDENT_HEATMAP_WEIGHT_BINDING.includes('unresolved-window factor 0.58'));
  check('incident radius binding is intensity-only with exact range', INCIDENT_RADIUS_BINDING.min === 0.045 && INCIDENT_RADIUS_BINDING.max === 0.12 && INCIDENT_RADIUS_BINDING.note.includes('spatial precision is never encoded in radius') && INCIDENT_RADIUS_BINDING.intensityFormula.includes('spatial precision coefficient is exactly 0') && INCIDENT_RADIUS_BINDING.intensityFormula.includes('casualtyBoost'));
}

console.log('\nscenario 6: non-incident reference language is explicit and layer-specific');
{
  const layers = Object.values(NON_INCIDENT_SPATIAL_SEMANTICS);
  check('all five geospatial non-incident layers have binding semantics', layers.length === 5 && new Set(layers.map((layer) => layer.layer)).size === 5);
  check('every non-incident layer explicitly says it is not an incident', layers.every((layer) => /never|not/.test(layer.nonIncidentLanguage) && layer.spatialMeaning.length > 30));
  check('GDELT centroid language is never incident-site language', gdeltSpatialAssessment({ coordinatePrecision: 'world-admin1-centroid', locationType: 5 }).coordinateMeaning.includes('never an incident site'));
  check('GDELT city language remains mention geography, not verified incident geography', gdeltSpatialAssessment({ coordinatePrecision: 'world-city-or-landmark', locationType: 4 }).coordinateMeaning.includes('never a verified incident site'));
  const outage = iodaSpatialAssessment({ coordinatePrecision: 'country-reference', coordinateNote: 'symbolic country-level placement, not an outage origin', entityType: 'country' });
  check('IODA country reference preserves source precision field and note', outage.precisionClass === 'country-reference' && outage.sourceField === 'coordinatePrecision' && outage.coordinateMeaning.includes('not an outage origin'));
  const relief = reliefwebSpatialAssessment({ coordinatePrecision: 'country-centroid', coordinateNote: 'centroid only; not an incident', location: { precision: 'country-centroid', note: 'centroid only; not an incident' } });
  check('ReliefWeb spatial assessment remains centroid-only', relief.precisionClass === 'country-centroid' && relief.coordinateMeaning.includes('not an incident'));
  check('GNSS semantics bind hex geometry rather than incident points', NON_INCIDENT_SPATIAL_SEMANTICS.gpsInterference.geometryBinding.includes('exact publisher grid cell') && NON_INCIDENT_SPATIAL_SEMANTICS.gpsInterference.nonIncidentLanguage.includes('never an incident origin'));
}

console.log('\nscenario 7: natural-event precision classification and legacy fallback are conservative');
{
  check('USGS legacy id is instrumented point estimate', classifyNaturalEventSpatialPrecision({ id: 'usgs-test' }).precisionClass === 'instrumented-point');
  check('FIRMS legacy id is satellite pixel centroid', classifyNaturalEventSpatialPrecision({ id: 'firms-test' }).precisionClass === 'satellite-pixel-centroid');
  check('NOAA legacy id is broad area reference', classifyNaturalEventSpatialPrecision({ id: 'noaa-test' }).precisionClass === 'area-polygon-reference');
  check('EONET legacy id is event reference, not precise footprint', classifyNaturalEventSpatialPrecision({ id: 'EONET_1' }).precisionClass === 'event-reference-point');
  const unknown = classifyNaturalEventSpatialPrecision({ id: 'custom-row' });
  check('unknown natural coordinate precision requires caution geometry', unknown.precisionClass === 'unknown-reference' && unknown.requiresCautionGeometry === true);
  const explicit = classifyNaturalEventSpatialPrecision({ id: 'custom-row', coordinatePrecision: 'area-polygon-reference' });
  check('explicit natural coordinatePrecision is preserved verbatim', explicit.precisionClass === 'area-polygon-reference' && explicit.sourceValue === 'area-polygon-reference');
}

console.log('\nscenario 8: export projection carries precision semantics without fabricating radius');
{
  const projection = incidentSpatialExportProjection(classifyIncidentSpatialPrecision(acledEvent(1)));
  const keys = ['precisionClass', 'scaleRank', 'label', 'coordinateMeaning', 'sourceAuthority', 'sourceField', 'sourceValue', 'sourceValueMeaning', 'uncertaintyRadiusKm', 'displayRadiusKm', 'geometryTreatment', 'caveat'];
  check('spatial export projection exposes the complete precision contract', keys.every((key) => Object.hasOwn(projection, key)), keys.filter((key) => !Object.hasOwn(projection, key)).join(','));
  check('ACLED locality export does not invent an uncertainty radius', projection.uncertaintyRadiusKm === null && projection.displayRadiusKm === 18 && projection.caveat.includes('no source-supplied locality radius'));
  const measuredProjection = incidentSpatialExportProjection(classifyIncidentSpatialPrecision(ucdpEvent(2)));
  check('UCDP 25 km export preserves measured radius and caveat separation', measuredProjection.uncertaintyRadiusKm === 25 && measuredProjection.caveat.includes('not a damage footprint'));
}

console.log('\nscenario 9: rendering integration uses precision geometry, adaptive accounting, and non-mixed channels');
{
  const globe = readRepo('frontend/src/components/godseye/GodEyeGlobe.tsx');
  const rendering = readRepo('frontend/src/lib/globeRendering.ts');
  check('globe imports canonical precision classifiers/geometry', globe.includes('classifyIncidentSpatialPrecision') && globe.includes('buildIncidentUncertaintyGeometry') && globe.includes('classifyNaturalEventSpatialPrecision'));
  check('uncertainty geometry is independently adaptively capped and force-preserves selected incidents', globe.includes('renderProfile.caps.incidentUncertainty') && globe.includes('forcedIncluded') && globe.includes('central incident points stay clickable'));
  check('uncertainty paths are included in the shared path layer', globe.includes('...incidentUncertaintyPaths'));
  check('signal arcs exclude coarse/unknown spatial precision and expose non-causal endpoint meaning', globe.includes('classifyIncidentSpatialPrecision(event).scaleRank <= 3') && globe.includes('not movement, causality, or a verified route') && globe.includes('.arcLabel'));
  check('incident heatmap applies spatial precision weights', globe.includes('INCIDENT_HEATMAP_SPATIAL_WEIGHTS[incidentSpatialAssessmentFor(conflictEvent).precisionClass]'));
  check('reliefweb marker radius no longer mixes disaster kind with record count', !globe.includes('dominantKind === "disaster" ? 0.01 : 0'));
  check('incident radius no longer mixes severity/selection/playback with intensity', !globe.includes('severityPointRadius') && !globe.includes('selected) return 0.23') && globe.includes('incidentPointRadius(point as ConflictEvent)'));
  check('transport particle sizes no longer encode stale freshness as a second size variable', !globe.includes('assessment.state === "stale" ? 0.047') && !globe.includes('tle.assessment.state === "stale" ? 0.041'));
  check('GDELT/ReliefWeb/environmental reference rings render as path geometry', globe.includes('gdeltReferencePaths') && globe.includes('reliefwebReferencePaths') && globe.includes('naturalCautionPaths') && globe.includes('naturalReference'));
  check('GDELT reference rings apply to both city mentions and centroids', !globe.includes('=== 1\n      ? referenceRingPaths') && globe.includes('centroid ? 45 : 26'));
  check('instrumented environmental points remain non-incident reference geometry', globe.includes('caution ? "naturalCaution" : "naturalReference"')); 
  check('render caps include incident uncertainty at every detail level', rendering.includes('incidentUncertainty: 48') && rendering.includes('incidentUncertainty: 76') && rendering.includes('incidentUncertainty: 110'));
  check('render account keys include incidentUncertainty for source-status disclosure', rendering.includes('| "incidentUncertainty"') && rendering.includes('"incidentUncertainty",'));
  check('source-status panel explains uncertainty geometry is supplemental and never removes incident inspection', readRepo('frontend/src/components/godseye/SourceStatusPanel.tsx').includes('culled uncertainty geometry never removes the clickable central incident point'));
  check('tier scaling preserves a minimum uncertainty-geometry budget', rendering.includes('incidentUncertainty: 8') && rendering.includes('MIN_CAPS.incidentUncertainty'));
}

console.log('\nscenario 10: legend is binding, exact, and discloses culling rather than decorating silently');
{
  const legend = readRepo('frontend/src/components/godseye/MapLegend.tsx');
  check('legend is explicitly binding', legend.includes('Binding cartographic legend') && legend.includes('Every channel below is binding'));
  check('legend binds severity colors and exact incident radius model', legend.includes('INCIDENT_RADIUS_BINDING') && legend.includes('solid core color =') && legend.includes('severity only'));
  check('legend renders every precision class from the canonical registry', legend.includes('precisionOrder') && SPATIAL_PRECISION_LEGEND_ENTRIES.length === 10 && ['point', 'local-25km', 'locality-centroid', 'district', 'province', 'linear-fuzzy', 'country', 'offshore-airspace', 'coarse', 'unknown'].every((key) => legend.includes(`"${key}"`)));
  check('legend distinguishes measured and symbolic uncertainty radii', legend.includes('Only the UCDP 25 km ring is a source-stated radius') && legend.includes('Fixed symbolic cues are scale-class warnings'));
  check('legend dynamically discloses adaptive uncertainty-geometry culling', legend.includes('accounts.incidentUncertainty') && legend.includes('adaptively culled') && legend.includes('central incident points remain clickable'));
  check('legend binds exact freshness alpha multipliers', ['×1.00', '×0.84', '×0.58', '×0.72', '×0.82', '×0.88', 'preserved ×0.78', 'stale-retained ×0.72'].every((text) => legend.includes(text)));
  check('legend binds temporal signal arcs and attention rings without spatial/causal overclaiming', legend.includes('temporal incident sequence only') && legend.includes('never movement, causality, a route') && legend.includes('never uncertainty, damage radius, footprint'));
  check('binding legend is available as a mobile disclosure as well as the desktop panel', legend.includes('xl:hidden') && legend.includes('hidden max-h-[calc(100vh-176px)]') && legend.includes('Binding legend</summary>'));
  check('legend binds non-incident exact colors/radii', ['#75bdd1', '#548498', '#9fb0c9', '#6d7a91', '#ff9a62', '#7dd8d0', '#f0c36d', '#93b8e8', '#a8a3d8', 'min 0.032 cap 0.074', 'min 0.038 cap 0.082', 'fixed radius 0.062'].every((text) => legend.includes(text)));
  check('legend states alpha never encodes severity/tone/magnitude/precision', legend.includes('Alpha never encodes severity, tone, magnitude, or spatial precision'));
  check('heatmap legend discloses spatial-weighted density formula', legend.includes('INCIDENT_HEATMAP_WEIGHT_BINDING') && legend.includes('density only, never severity or footprint'));
}

console.log('\nscenario 11: inspection surfaces expose exact coordinates and source precision fields');
{
  const detail = readRepo('frontend/src/components/godseye/EventDetailPanel.tsx');
  const reliefDetail = readRepo('frontend/src/components/godseye/ReliefWebDetailPanel.tsx');
  const tooltip = readRepo('frontend/src/components/godseye/GodEyeGlobe.tsx');
  check('incident detail panel classifies spatial precision canonically', detail.includes('classifyIncidentSpatialPrecision(event)') && detail.includes('incidentSpatialSummaryLine(spatialAssessment)'));
  check('incident detail panel exposes exact six-decimal coordinates and source field/value', detail.includes('toFixed(6)') && detail.includes('source field {spatialAssessment.sourceField') && detail.includes('sourceValueMeaning'));
  check('ACLED detail section exposes geo_precision, time_precision, admin, and centroid caveat', detail.includes('geo_precision') && detail.includes('time_precision') && detail.includes('even geo_precision 1 is not a street-corner'));
  check('copyable incident brief includes spatial precision and exact coordinate', detail.includes('SPATIAL PRECISION:') && detail.includes('LOCATION: ${event.lat.toFixed(6)}'));
  check('ReliefWeb inspection exposes precision source field and six-decimal centroid', reliefDetail.includes('reliefwebSpatialAssessment(record)') && reliefDetail.includes('toFixed(6)') && reliefDetail.includes('source field {spatial.sourceField}'));
  check('globe incident tooltip carries exact coordinate and precision meaning', tooltip.includes('Stored coordinate ${conflictEvent.lat.toFixed(5)}') && tooltip.includes('incidentSpatialSummaryLine(spatialAssessment)'));
  check('natural tooltip carries coordinate precision and geometry type', tooltip.includes('classifyNaturalEventSpatialPrecision(naturalEvent)') && tooltip.includes('geometry ${escapeHtml(naturalEvent.geometryType'));
}

console.log('\nscenario 12: ingestion retains source precision fields and avoids first-vertex polygon false precision');
{
  const ingestion = readRepo('scripts/build-osint-snapshot.mjs');
  check('ACLED API query requests geo_precision/time_precision/source fields', ingestion.includes('time_precision') && ingestion.includes('geo_precision') && ingestion.includes('source_scale'));
  check('ACLED normalized records retain verbatim metadata object', ingestion.includes('acled: {') && ingestion.includes('geo_precision: integerOrNull(event.geo_precision)') && ingestion.includes('time_precision: integerOrNull(event.time_precision)'));
  check('ACLED ingestion rationale rejects street-level upgrading', ingestion.includes('rather than a street-level origin'));
  check('natural ingestion attaches coordinate precision notes for USGS/GDACS/FIRMS/EONET/NOAA', ['instrumented-point', 'event-reference-point', 'satellite-pixel-centroid', 'area-polygon-reference'].every((value) => ingestion.includes(`'${value}'`)));
  check('polygon references are derived centroids/references rather than first vertices', ingestion.includes('geoJsonReferenceCoordinate') && !ingestion.includes('const first = geometry.type'));
  check('NOAA alert note explicitly denies precise impact origin', ingestion.includes('never a precise impact origin'));
  check('FIRMS note explicitly denies ignition/perimeter reading', ingestion.includes('not the ignition point, fire perimeter'));
}

console.log('\nscenario 13: analyst export carries machine-readable spatial precision fields');
{
  const exporter = readRepo('frontend/src/lib/analystExport.ts');
  const harness = readRepo('scripts/validate-analyst-export.mjs');
  check('export incidents embed spatial precision projection', exporter.includes('spatial: incidentSpatialExportProjection(classifyIncidentSpatialPrecision(event))'));
  check('export incidents retain ACLED scalar metadata separately', exporter.includes('acled: projectAcled(event.acled)') && exporter.includes('function projectAcled'));
  check('export-level spatial caveat forbids centroid-as-incident interpretation', exporter.includes('ANALYST_EXPORT_SPATIAL_PRECISION_CAVEAT') && exporter.includes('must never be interpreted as incident sites'));
  check('export bundle includes the spatial precision registry and channel bindings', exporter.includes('spatialPrecision: {') && exporter.includes('SPATIAL_PRECISION_LEGEND_ENTRIES') && exporter.includes('NON_INCIDENT_SPATIAL_SEMANTICS') && exporter.includes('INCIDENT_HEATMAP_WEIGHT_BINDING'));
  for (const column of ['spatial_precision_class', 'spatial_source_field', 'spatial_source_value', 'spatial_uncertainty_radius_km', 'spatial_display_radius_km', 'spatial_caveat', 'acled_geo_precision', 'acled_time_precision']) {
    check(`CSV header includes ${column}`, exporter.includes(`"${column}"`));
  }
  check('markdown export includes spatial precision lines', exporter.includes('- spatial precision:') && exporter.includes('no source-supplied numeric uncertainty radius'));
  check('analyst export harness transpiles spatial dependency', harness.includes('spatialPrecision.mjs') && harness.includes("'@/lib/spatialPrecision': './spatialPrecision.mjs'"));
}

console.log('\nscenario 14: fallback non-WebGL rendering preserves uncertainty semantics');
{
  const fallback = readRepo('frontend/src/components/godseye/GlobeFallback.tsx');
  check('fallback imports spatial precision classifiers', fallback.includes('classifyIncidentSpatialPrecision') && fallback.includes('classifyNaturalEventSpatialPrecision'));
  check('fallback incident markers include dashed/dotted uncertainty rings and precision aria labels', fallback.includes('uncertaintySize') && fallback.includes('border-dashed') && fallback.includes('${spatial.label}'));
  check('fallback natural reference points expose caution rings', fallback.includes('requiresCautionGeometry') && fallback.includes('border-dashed border-amber-200/45') && fallback.includes('border-dotted border-emerald-200/40'));
  check('fallback header discloses spatial precision semantics', fallback.includes('freshness and spatial-precision semantics preserved'));
}

console.log('\nscenario 15: committed chunk data obeys coordinate and precision contracts');
{
  const conflictEvents = chunkCollection('conflict', 'mapOfWarsEvents');
  const environmental = chunkCollection('environmental', 'naturalEvents');
  const outages = chunkCollection('connectivity', 'internetOutages');
  const gdelt = chunkCollection('media-context', 'gdeltGeoNews');
  const reliefweb = chunkCollection('humanitarian', 'reliefwebRecords');
  check('conflict chunk coordinates are valid when rows exist', conflictEvents.every((event) => finiteCoordinate(event.lat, event.lon ?? event.lng)), `${conflictEvents.length} rows`);
  const invalidUcdp = conflictEvents.filter((event) => event.ucdp && (!Number.isInteger(event.ucdp.where_prec) || event.ucdp.where_prec < 1 || event.ucdp.where_prec > 7));
  check('committed UCDP rows retain in-contract where_prec', invalidUcdp.length === 0, `${invalidUcdp.length} invalid`);
  const invalidAcled = conflictEvents.filter((event) => event.acled && (!Number.isInteger(event.acled.geo_precision) || event.acled.geo_precision < 1 || event.acled.geo_precision > 3));
  check('committed ACLED rows retain in-contract geo_precision', invalidAcled.length === 0, `${invalidAcled.length} invalid`);
  const validNatural = new Set(['instrumented-point', 'satellite-pixel-centroid', 'event-reference-point', 'area-polygon-reference', 'unknown-reference']);
  check('environmental rows either carry valid precision vocabulary or legacy omissions', environmental.every((event) => event.coordinatePrecision == null || validNatural.has(event.coordinatePrecision)), `${environmental.length} rows`);
  check('IODA rows carry only country/region reference precision', outages.every((event) => ['country-reference', 'region-reference'].includes(event.coordinatePrecision)), `${outages.length} rows`);
  check('GDELT rows carry only documented gazetteer precision classes', gdelt.every((event) => ['us-state-centroid', 'us-city-or-landmark', 'world-city-or-landmark', 'world-admin1-centroid'].includes(event.coordinatePrecision)), `${gdelt.length} rows`);
  check('ReliefWeb rows either carry centroid precision notes or are honestly coordinateless', reliefweb.every((record) => !record.location || Boolean(record.coordinateNote || record.location.note)), `${reliefweb.length} rows`);
}

console.log(`\nspatial precision validation: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('\nfailures:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, checks: passed }, null, 2));
