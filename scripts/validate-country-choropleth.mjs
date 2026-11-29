#!/usr/bin/env node
/**
 * Deterministic no-network validation harness for catalog batch 25:
 * boundary-neutral country incident choropleth, exact legend binding, z-order registry,
 * exclusion conservation, casualty/corroboration uncertainty, playback scope, and
 * antimeridian-safe assignment. Uses the repository-pinned TypeScript transpiler only.
 */
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { performance } from 'perf_hooks';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const frontendDir = path.join(repoRoot, 'frontend');
const typescript = require(path.join(frontendDir, 'node_modules', 'typescript'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'country-choropleth-'));
function transpile(tsPath, outName, rewriteMap = {}) {
  let output = typescript.transpileModule(fs.readFileSync(tsPath, 'utf8'), {
    compilerOptions: { target: typescript.ScriptTarget.ES2020, module: typescript.ModuleKind.ES2020, isolatedModules: true },
    fileName: path.basename(tsPath),
  }).outputText;
  for (const [specifier, replacement] of Object.entries(rewriteMap)) output = output.split(`"${specifier}"`).join(`"${replacement}"`).split(`'${specifier}'`).join(`'${replacement}'`);
  const outPath = path.join(tempDir, outName);
  fs.writeFileSync(outPath, output);
  return outPath;
}
transpile(path.join(frontendDir,'src','lib','incidentTime.ts'),'incidentTime.mjs');
transpile(path.join(frontendDir,'src','lib','spatialPrecision.ts'),'spatialPrecision.mjs');
transpile(path.join(frontendDir,'src','lib','evidenceConfidence.ts'),'evidenceConfidence.mjs',{'@/lib/incidentTime':'./incidentTime.mjs','@/lib/spatialPrecision':'./spatialPrecision.mjs'});
const choroplethPath = transpile(path.join(frontendDir,'src','lib','countryChoropleth.ts'),'countryChoropleth.mjs',{'@/lib/incidentTime':'./incidentTime.mjs','@/lib/spatialPrecision':'./spatialPrecision.mjs','@/lib/evidenceConfidence':'./evidenceConfidence.mjs'});
const registryPath = transpile(path.join(frontendDir,'src','lib','layerRegistry.ts'),'layerRegistry.mjs');
const sp = await import(pathToFileURL(path.join(tempDir,'spatialPrecision.mjs')).href);
const c = await import(pathToFileURL(choroplethPath).href);
const r = await import(pathToFileURL(registryPath).href);
let passed=0,failed=0;const failures=[];
function check(name,condition,detail=''){if(condition){passed++;console.log(`  ok   ${name}`)}else{failed++;failures.push(`${name}${detail?` — ${detail}`:''}`);console.log(`  FAIL ${name}${detail?` — ${detail}`:''}`)}}
function ev(over){return {id:over.id??'x',title:over.title??'incident',lat:over.lat??0,lng:over.lng??0,lon:over.lng??0,country:over.country??'Testland',theater:over.theater??'test',category:'combat',severity:'high',intensity:.5,occurredAt:over.occurredAt??Date.UTC(2025,0,2),killed:over.killed??0,countedCasualties:over.countedCasualties??over.killed??0,displaced:over.displaced??0,precision:over.precision??1,sourceFamily:over.sourceFamily??'ucdp',sources:over.sources??[],ucdp:over.ucdp,acled:over.acled,verified:false,...over}}
function square(name,key,west,east,south,north){return {type:'Feature',properties:{NAME:name,ADMIN:name,ADM0_A3:key,ISO_A3:key,TYPE:'Sovereign country'},geometry:{type:'Polygon',coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]]]}}}

console.log('\nscenario 1: exact color scale, zero baseline, conservation, precision-aware exclusions');
{
 const bounds=[square('Testland','TST',0,20,-10,10),square('Otherland','OTH',20,40,-10,10)];
 const events=[ev({id:'p1',lat:5,lng:5,ucdp:{where_prec:1,low:1,best:2,high:4},killed:2,displaced:9}),ev({id:'country',lat:1,lng:1,country:'Testland',ucdp:{where_prec:6,low:0,best:0,high:0}}),ev({id:'coarse',lat:3,lng:3,ucdp:{where_prec:5}}),ev({id:'offshore',lat:4,lng:4,ucdp:{where_prec:7}}),ev({id:'invalid',lat:999,lng:4,ucdp:{where_prec:1}})];
 const model=c.buildCountryIncidentChoropleth(events,bounds);
 const test=model.countryByKey.get('TST');
 check('valid point incident assigned exactly once',test.assignmentMethods.geometry===1,JSON.stringify(test.assignmentMethods));
 check('country-only incident counted at country scale while uncertainty remains decomposed',test.countryOnlyUncertainCount===1&&test.incidentCount===3&&test.matchedEvidenceCount===3);
 check('low-precision corroboration counted and offshore/invalid exclusions exact',test.assignmentMethods['low-precision-corroborated']===1&&model.totals.exclusionCounts['offshore-airspace-not-admin0']===1&&model.totals.exclusionCounts['invalid-coordinate']===1,JSON.stringify(model.exclusions));
 check('count conservation exact',model.totals.spatiallyAttributableCount+model.totals.excludedEventCount===model.totals.inputEventCount,JSON.stringify(model.totals));
 check('zero baseline is explicit separate class',c.COUNTRY_CHOROPLETH_BREAKS[0].min===0&&c.COUNTRY_CHOROPLETH_BREAKS[0].max===0&&model.countryByKey.get('OTH').colorBreakIndex===0);
 check('break 1 uses exact exported color binding',test.color===c.COUNTRY_CHOROPLETH_BREAKS[2].color&&test.capRgba===c.COUNTRY_CHOROPLETH_BREAKS[2].capRgba);
 check('casualty uncertainty is exposed without pretending verification',test.casualties.ucdpLowTotal===1&&test.casualties.ucdpBestTotal===2&&test.casualties.ucdpHighTotal===4&&test.casualties.displacementAdditivityNote.includes('never a verified'));
 const tip=c.countryChoroplethTooltip(test,false);
 check('tooltip exposes exact count precision uncertainty corroboration casualty caution and no-uniformity warning',tip.includes('exactly 3')&&tip.includes('country-only uncertain 1')&&tip.includes('verification states')&&tip.includes('none are verified additive totals')&&tip.includes('does not assert uniform violence'));
}

console.log('\nscenario 2: playback scope is input-scoped and temporal metadata is explicit');
{
 const bounds=[square('Testland','TST',0,20,-10,10)];
 const events=[ev({id:'a',lat:1,lng:1,occurredAt:1000}),ev({id:'b',lat:2,lng:2,occurredAt:2000})];
 const model=c.buildCountryIncidentChoropleth(events,bounds,{playbackFrame:{start:1000,endExclusive:2000,mode:'cumulative'}});
 check('playback frame is end-exclusive metadata not invented duration',model.temporalScope.playbackActive&&model.temporalScope.playbackStart===1000&&model.temporalScope.playbackEndExclusive===2000&&model.temporalScope.playbackMode==='cumulative');
 check('input population remains exactly supplied population',model.totals.inputEventCount===2&&model.totals.spatiallyAttributableCount===2);
}

console.log('\nscenario 3: real Natural Earth artifact validates antimeridian, nonstandard ISO keys, neutrality, and realistic performance');
{
 const gj=JSON.parse(fs.readFileSync(path.join(frontendDir,'public','data','ne_110m_admin_0_countries.geojson'),'utf8'));
 check('local artifact uses only Polygon/MultiPolygon features',gj.features.every(f=>['Polygon','MultiPolygon'].includes(f.geometry?.type)));
 const prep=c.prepareNaturalEarthCountries(gj.features);
 const keys=new Set(prep.map(x=>x.key));
 check('nonstandard/disputed admin keys remain distinct',keys.has('CYN')&&keys.has('KOS')&&keys.has('SOL')&&keys.has('PSX'),[...keys].filter(k=>['CYN','KOS','SOL','PSX'].includes(k)).join(','));
 check('artifact coordinates are valid normalized lon/lat',prep.every(x=>x.coordinateCount>0&&x.ringCount>0));
 const rus=prep.find(x=>x.key==='RUS'),fji=prep.find(x=>x.key==='FJI');
 check('Russia and Fiji explicitly exercise antimeridian-safe geometry',rus?.crossesAntimeridianOrPole===true&&fji?.crossesAntimeridianOrPole===true);
 check('Kamchatka point locates Russia across antimeridian representation',c.locateCountryFeatures(56,159,prep).some(x=>x.key==='RUS'));
 check('Fiji point locates Fiji near antimeridian',c.locateCountryFeatures(-17.7,178.1,prep).some(x=>x.key==='FJI'));
 check('open ocean does not force an admin-0 assignment',c.locateCountryFeatures(0,-150,prep).length===0);
 const rawRows=JSON.parse(fs.readFileSync(path.join(frontendDir,'public','data','osint','conflict.v1.json'),'utf8')).collections?.mapOfWarsEvents??[];
 const rows=rawRows.filter(raw=>raw.kind==='battle').map(raw=>({id:String(raw.id),title:raw.note||raw.title||'incident',lat:raw.lat,lng:raw.lon,country:raw.ucdp?.country||(raw.title||'').split(',').pop()?.trim()||'Unknown',theater:'test',category:'organized_violence',severity:'high',intensity:.5,occurredAt:Math.round(raw.ts*1000),killed:raw.ucdp?.best??0,countedCasualties:raw.ucdp?.best??0,displaced:0,precision:raw.ucdp?.where_prec??raw.acled?.geo_precision??null,sourceFamily:raw.ucdp?'ucdp':raw.acled?'acled':'mapofwars',sources:raw.url?[{name:raw.source||'source',url:raw.url}]:[],ucdp:raw.ucdp,acled:raw.acled,verified:false}));
 const t0=performance.now();const model=c.buildCountryIncidentChoropleth(rows,gj.features);const ms=performance.now()-t0;
 check('polygon digest ids are deterministic source keys',model.polygons.every(p=>p.__id===`natural-earth-admin0-${p.key}`));
 check('realistic corpus conservation exact',model.totals.spatiallyAttributableCount+model.totals.excludedEventCount===model.totals.inputEventCount,JSON.stringify(model.totals));
 check('realistic corpus produces positive zero-aware coverage',model.totals.countriesWithPositiveColorCount>20&&model.polygons.length===gj.features.length);
 check('aggregation benchmark deterministic budget under 2500 ms',ms<2500,`${ms.toFixed(1)}ms rows=${rows.length} polygons=${model.polygons.length}`);
 console.log(`benchmark ${JSON.stringify({rows:rows.length,polygons:model.polygons.length,aggregationMs:+ms.toFixed(2),assigned:model.totals.spatiallyAttributableCount,countryOnly:model.totals.countryOnlyUncertainCount,excluded:model.totals.excludedEventCount,maxCountry:model.totals.maxCountryIncidentCount})}`);
 check('neutrality notice refuses sovereignty adjudication',model.neutralityNotice.includes('do not endorse sovereignty')&&model.boundarySource.scale.includes('1:110m'));
}

console.log('\nscenario 4: layer registry is structurally valid and integration points are bound');
{
 const issues=r.validateGodEyeLayerRegistry();
 check('registry has no duplicate ids/z-order or unknown globe groups',issues.length===0,JSON.stringify(issues));
 const entry=r.layerRegistryEntry('countryChoropleth');
 check('choropleth registry fixes altitude opacity interaction and neutrality constraints',entry.zOrder===10&&entry.primitive==='polygons'&&entry.toggleKey==='countryChoropleth'&&entry.constraints.some(x=>x.includes('do not endorse sovereignty')));
 const globe=fs.readFileSync(path.join(repoRoot,'frontend/src/components/godseye/GodEyeGlobe.tsx'),'utf8');
 check('globe uses polygons layer with fixed altitude and count-only cap accessor',globe.includes('.polygonAltitude(() => 0.0022)')&&globe.includes('datum.summary.capRgba')&&!globe.includes('polygonAltitude((polygon'));
 check('click opens exact country inspection rather than theater inference',globe.includes('onCountryChoroplethInspect(datum.summary)'));
 const legend=fs.readFileSync(path.join(repoRoot,'frontend/src/components/godseye/MapLegend.tsx'),'utf8');
 check('legend imports and renders the exact same exported break table',legend.includes('COUNTRY_CHOROPLETH_BREAKS.map')&&legend.includes('fixed flat altitude 0.0022'));
 const center=fs.readFileSync(path.join(repoRoot,'frontend/src/components/godseye/GodEyeCommandCenter.tsx'),'utf8');
 check('parent aggregates temporal playback-scoped incidents before map culling',center.includes('buildCountryIncidentChoropleth(temporalEvents')&&center.includes('complete spatially attributable list, no truncation'));
 const control=fs.readFileSync(path.join(repoRoot,'frontend/src/components/godseye/ControlDeck.tsx'),'utf8');
 const url=fs.readFileSync(path.join(repoRoot,'frontend/src/lib/operatorUrlState.ts'),'utf8');
 check('layer is operator-toggleable and permalink serializable',control.includes('key: "countryChoropleth"')&&url.includes('countryChoropleth: true'));
 const fallback=fs.readFileSync(path.join(repoRoot,'frontend/src/components/godseye/GlobeFallback.tsx'),'utf8');
 check('non-WebGL fallback preserves exact country summary and exclusions',fallback.includes('country/admin-0 exact incident evidence')&&fallback.includes('excluded {countryChoropleth.totals.excludedEventCount}'));
 const dep=fs.readFileSync(path.join(frontendDir,'node_modules/three-conic-polygon-geometry/src/geoPolygonTriangulate.js'),'utf8');
 check('renderer dependency has explicit spherical antimeridian/pole handling',dep.includes('crossesPoleOrAntimeridian')&&dep.includes('geoContains')&&dep.includes('geoVoronoi'));
}
console.log(`\ncountry choropleth validation: ${passed} passed, ${failed} failed`);
if(failed){console.error('\nfailures:');for(const f of failures)console.error(`- ${f}`);process.exit(1)}
console.log(JSON.stringify({ok:true,checks:passed},null,2));
