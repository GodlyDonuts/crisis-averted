import type { ConflictEvent, UnifiedVerificationState } from "@/types/conflict";
import { classifyIncidentSpatialPrecision, type IncidentSpatialPrecisionClass } from "@/lib/spatialPrecision";
import { getIncidentEvidenceAssessment } from "@/lib/evidenceConfidence";
import { resolveIncidentOccurrenceWindow } from "@/lib/incidentTime";

/**
 * Boundary-neutral country/admin-0 incident choropleth aggregation
 * (catalog batch 25, country-incident-choropleth/v1).
 *
 * The module is deliberately pure and deterministic. It uses the committed Natural Earth
 * admin-0 geometry as cartographic reference geometry only. No sovereignty, boundary, or
 * territorial claim is endorsed or adjudicated. Incident color encodes exactly one variable:
 * the count of valid filtered/playback-scoped incidents that are spatially attributable at
 * admin-0 scale. Country-only and low-precision source records may count at country scale when their admin-0
 * attribution evidence is explicit; their uncertainty remains decomposed in tooltips/inspection. Unlocated,
 * offshore, overlapping-boundary-ambiguous, and unmatched records are explicit exclusions.
 */
export const COUNTRY_CHOROPLETH_SCHEMA_VERSION = "country-incident-choropleth/v1";
export const NATURAL_EARTH_NEUTRALITY_NOTICE =
  "Natural Earth admin-0 geometry is used solely as documented cartographic reference geometry. Feature labels reproduce source geometry labels and do not endorse sovereignty, boundary, or territorial claims.";
export const COUNTRY_CHOROPLETH_COLOR_BINDING =
  "cap color class = exact count of valid filtered/playback-scoped incidents with explicit admin-0 attribution evidence in the source geometry/metadata; count-only sequential scale with explicit zero baseline. Altitude, stroke, opacity class, and side color do not encode casualties, severity, confidence, displacement, or any other variable.";

export interface NaturalEarthCountryFeature {
  type: string;
  properties: {
    NAME?: string;
    ADMIN?: string;
    NAME_LONG?: string;
    FORMAL_EN?: string | null;
    BRK_NAME?: string;
    ISO_A3?: string;
    ISO_A3_EH?: string;
    ADM0_A3?: string;
    SOVEREIGNT?: string;
    TYPE?: string;
    NOTE_ADM0?: string | null;
    NOTE_BRK?: string | null;
    featurecla?: string;
    [key: string]: unknown;
  };
  geometry: {
    type?: string;
    coordinates?: unknown;
  } | null;
}

type LonLat = [number, number];
type Ring = LonLat[];
type PolygonRings = Ring[];

interface PreparedPolygon {
  rings: PolygonRings;
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number; longitudeWrapUnsafe: boolean };
}

export interface PreparedNaturalEarthCountry {
  key: string;
  neutralName: string;
  adminName: string;
  featureType: string;
  iso3: string | null;
  adm0A3: string;
  boundaryNote: string | null;
  aliases: string[];
  polygons: PreparedPolygon[];
  geometry: NonNullable<NaturalEarthCountryFeature["geometry"]>;
  crossesAntimeridianOrPole: boolean;
  ringCount: number;
  coordinateCount: number;
  valid: boolean;
  validationIssues: string[];
  feature: NaturalEarthCountryFeature;
}

export interface CountryChoroplethBreak {
  index: number;
  min: number;
  /** Inclusive maximum; null means unbounded. */
  max: number | null;
  label: string;
  color: string;
  capRgba: string;
}

/**
 * Seven exact integer count classes. Positive classes use a restrained cividis-derived
 * perceptually sequential blue-to-yellow ramp (colorblind-safer than red/green ramps), held at
 * subdued constant alpha. Zero has its own neutral baseline class so zero is never confused with
 * missing data or with the lowest positive count.
 */
export const COUNTRY_CHOROPLETH_BREAKS: CountryChoroplethBreak[] = [
  { index: 0, min: 0, max: 0, label: "0", color: "#162633", capRgba: "rgba(22,38,51,0.10)" },
  { index: 1, min: 1, max: 2, label: "1–2", color: "#1F3E6E", capRgba: "rgba(31,62,110,0.30)" },
  { index: 2, min: 3, max: 5, label: "3–5", color: "#575C6E", capRgba: "rgba(87,92,110,0.32)" },
  { index: 3, min: 6, max: 12, label: "6–12", color: "#7F7C75", capRgba: "rgba(127,124,117,0.34)" },
  { index: 4, min: 13, max: 25, label: "13–25", color: "#A49D78", capRgba: "rgba(164,157,120,0.36)" },
  { index: 5, min: 26, max: 60, label: "26–60", color: "#D5C164", capRgba: "rgba(213,193,100,0.38)" },
  { index: 6, min: 61, max: null, label: "61+", color: "#FDEA45", capRgba: "rgba(253,234,69,0.40)" },
];

export const COUNTRY_CHOROPLETH_ZERO_BASELINE = COUNTRY_CHOROPLETH_BREAKS[0];

export type CountryAssignmentMethod =
  | "geometry"
  | "geometry-metadata-disambiguated"
  | "metadata-coordinate-unmatched"
  | "low-precision-corroborated"
  | "country-only-metadata";

export type CountryExclusionReason =
  | "invalid-coordinate"
  | "invalid-incident-contract"
  | "coarse-or-unknown-spatial-precision"
  | "offshore-airspace-not-admin0"
  | "boundary-ambiguous"
  | "no-boundary-or-metadata-match";

export interface CountryIncidentExclusion {
  eventId: string;
  reason: CountryExclusionReason;
  precisionClass: IncidentSpatialPrecisionClass | "invalid";
  detail: string;
}

export interface CountryCasualtyUncertaintySummary {
  /** Sum of normalized publisher point/best values. It is not a verified death toll. */
  reportedKilledBestOrPoint: number;
  ucdpLowTotal: number;
  ucdpBestTotal: number;
  ucdpHighTotal: number;
  ucdpRangeRecordCount: number;
  ucdpUncertaintyWidenedRecordCount: number;
  casualtyPositiveRecordCount: number;
  casualtyUnknownOrZeroAmbiguityNote: string;
  reportedDisplacedSum: number;
  displacementPositiveRecordCount: number;
  displacementAdditivityNote: string;
}

export interface CountryIncidentSummary {
  key: string;
  neutralName: string;
  adminName: string;
  featureType: string;
  iso3: string | null;
  adm0A3: string;
  boundaryNote: string | null;
  incidentCount: number;
  colorBreakIndex: number;
  color: string;
  capRgba: string;
  exactCountLabel: string;
  pointPrecisionCount: number;
  subnationalPrecisionCount: number;
  metadataFallbackCount: number;
  lowPrecisionAttributionCount: number;
  boundaryDisambiguatedCount: number;
  countryOnlyUncertainCount: number;
  matchedEvidenceCount: number;
  verificationStateCounts: Record<UnifiedVerificationState, number>;
  corroboratedCount: number;
  confirmedAuthoritativeCount: number;
  contestedCount: number;
  multiFamilyIncidentCount: number;
  independentFamilyEvidenceCount: number;
  publisherVerifiedFlagCount: number;
  casualties: CountryCasualtyUncertaintySummary;
  earliestOccurredAt: number | null;
  latestOccurredAt: number | null;
  temporalPrecisionCounts: { second: number; day: number; range: number; unresolved: number };
  focusLat: number;
  focusLng: number;
  events: ConflictEvent[];
  countryOnlyEvents: ConflictEvent[];
  assignmentMethods: Record<CountryAssignmentMethod, number>;
  theaterCounts: Record<string, number>;
  overclaimingNotice: string;
}

export interface CountryChoroplethPolygonDatum {
  key: string;
  /** Deterministic digest identity consumed by three-globe; prevents random re-keying/re-tessellation. */
  __id: string;
  geometry: NonNullable<NaturalEarthCountryFeature["geometry"]>;
  feature: NaturalEarthCountryFeature;
  summary: CountryIncidentSummary;
}

export interface CountryChoroplethTotals {
  boundaryFeatureCount: number;
  validBoundaryFeatureCount: number;
  invalidBoundaryFeatureCount: number;
  inputEventCount: number;
  contractValidEventCount: number;
  spatiallyAttributableCount: number;
  pointPrecisionCount: number;
  subnationalPrecisionCount: number;
  countryOnlyUncertainCount: number;
  metadataFallbackCount: number;
  lowPrecisionAttributionCount: number;
  boundaryDisambiguatedCount: number;
  matchedEvidenceCount: number;
  excludedEventCount: number;
  exclusionCounts: Record<CountryExclusionReason, number>;
  countriesWithPositiveColorCount: number;
  countriesWithCountryOnlyUncertainty: number;
  maxCountryIncidentCount: number;
}

export interface CountryChoroplethModel {
  schemaVersion: string;
  polygons: CountryChoroplethPolygonDatum[];
  countryByKey: Map<string, CountryIncidentSummary>;
  totals: CountryChoroplethTotals;
  exclusions: CountryIncidentExclusion[];
  breaks: CountryChoroplethBreak[];
  colorBinding: string;
  neutralityNotice: string;
  boundarySource: {
    label: string;
    artifactPath: string;
    publisher: string;
    license: string;
    scale: string;
    neutralityNotice: string;
  };
  temporalScope: {
    playbackActive: boolean;
    playbackMode: string | null;
    playbackStart: number | null;
    playbackEndExclusive: number | null;
    earliestOccurredAt: number | null;
    latestOccurredAt: number | null;
  };
}

function normalizeLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function validCoordinate(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function normalizeCountryText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

const EVENT_COUNTRY_ALIASES: Record<string, string> = {
  yemennorthyemen: "yemen",
  drcongozaire: "democraticrepublicofthecongo",
  democraticrepublicofcongo: "democraticrepublicofthecongo",
  congodemocraticrepublic: "democraticrepublicofthecongo",
  republicofcongo: "republicofthecongo",
  russiasovietunion: "russia",
  russianfederation: "russia",
  myanmarburma: "myanmar",
  syrianarabrepublic: "syria",
  iranislamicrepublicof: "iran",
  venezuelabolivarianrepublicof: "venezuela",
  vietnamsocialistrepublic: "vietnam",
  laopeoplesdemocraticrepublic: "laos",
  moldovarepublicof: "moldova",
  tanzaniaunitedrepublicof: "tanzania",
  ivorycoast: "cotedivoire",
  cotedivoire: "cotedivoire",
  czechia: "czechrepublic",
  egyptarabrepublicof: "egypt",
  southkorea: "southkorea",
  northkorea: "northkorea",
  turkiye: "turkey",
  brunei: "bruneidarussalam",
  easttimor: "timorleste",
  eswatini: "swaziland",
};

function canonicalEventCountryKey(value: string | null | undefined): string {
  const normalized = normalizeCountryText(value);
  return EVENT_COUNTRY_ALIASES[normalized] ?? normalized;
}

function asLonLat(value: unknown): LonLat | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lng = value[0];
  const lat = value[1];
  if (typeof lng !== "number" || typeof lat !== "number" || !validCoordinate(lat, lng)) return null;
  return [lng, lat];
}

function polygonBBox(rings: PolygonRings): PreparedPolygon["bbox"] {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let wrap = false;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      const [lng, lat] = ring[index];
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      const next = ring[(index + 1) % ring.length];
      if (Math.abs(next[0] - lng) > 180 || Math.abs(Math.abs(lng) - 180) < 1e-9) wrap = true;
    }
  }
  return { minLat, maxLat, minLng, maxLng, longitudeWrapUnsafe: wrap };
}

function parsePolygons(feature: NaturalEarthCountryFeature): { polygons: PreparedPolygon[]; issues: string[]; coordinateCount: number; ringCount: number } {
  const issues: string[] = [];
  const geometry = feature.geometry;
  const raw = geometry?.coordinates;
  const rawPolygons = geometry?.type === "Polygon"
    ? [raw]
    : geometry?.type === "MultiPolygon"
      ? raw
      : [];
  if (!Array.isArray(rawPolygons) || rawPolygons.length === 0) {
    return { polygons: [], issues: [`unsupported or missing ${geometry?.type ?? "unknown"} geometry`], coordinateCount: 0, ringCount: 0 };
  }
  const polygons: PreparedPolygon[] = [];
  let coordinateCount = 0;
  let ringCount = 0;
  for (const rawPolygon of rawPolygons) {
    if (!Array.isArray(rawPolygon)) continue;
    const rings: PolygonRings = [];
    for (const rawRing of rawPolygon) {
      if (!Array.isArray(rawRing)) continue;
      const ring = rawRing.map(asLonLat).filter((point): point is LonLat => point !== null);
      if (ring.length !== rawRing.length) issues.push("invalid coordinate tuple omitted");
      if (ring.length >= 4) {
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) issues.push("ring is not exactly closed");
        rings.push(ring);
        ringCount += 1;
        coordinateCount += ring.length;
      } else {
        issues.push("ring has fewer than four valid positions");
      }
    }
    if (rings.length > 0) polygons.push({ rings, bbox: polygonBBox(rings) });
  }
  if (polygons.length === 0 && issues.length === 0) issues.push("no valid polygon rings");
  return { polygons, issues, coordinateCount, ringCount };
}

function featureKey(feature: NaturalEarthCountryFeature): string {
  const candidates = [feature.properties.ADM0_A3, feature.properties.ISO_A3_EH, feature.properties.ISO_A3, feature.properties.BRK_NAME, feature.properties.NAME, feature.properties.ADMIN];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate && candidate !== "-99") return candidate.toUpperCase();
  }
  return `UNKNOWN-${normalizeCountryText(feature.properties.NAME ?? feature.properties.ADMIN ?? "feature")}`;
}

function boundaryNote(feature: NaturalEarthCountryFeature): string | null {
  const parts = [feature.properties.NOTE_ADM0, feature.properties.NOTE_BRK]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function prepareNaturalEarthCountries(features: NaturalEarthCountryFeature[]): PreparedNaturalEarthCountry[] {
  return features.map((feature) => {
    const parsed = parsePolygons(feature);
    const key = featureKey(feature);
    const neutralName = feature.properties.NAME ?? feature.properties.ADMIN ?? key;
    const adminName = feature.properties.ADMIN ?? neutralName;
    const aliases = [
      feature.properties.NAME,
      feature.properties.ADMIN,
      feature.properties.NAME_LONG,
      feature.properties.FORMAL_EN,
      feature.properties.BRK_NAME,
      feature.properties.ISO_A3,
      feature.properties.ISO_A3_EH,
      feature.properties.ADM0_A3,
    ]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0 && value !== "-99")
      .map((value) => normalizeCountryText(value))
      .filter(Boolean);
    const crosses = parsed.polygons.some((polygon) => polygon.bbox.longitudeWrapUnsafe)
      || parsed.polygons.some((polygon) => polygon.bbox.maxLat >= 89 || polygon.bbox.minLat <= -89);
    return {
      key,
      neutralName,
      adminName,
      featureType: feature.properties.TYPE ?? "admin-0 feature",
      iso3: feature.properties.ISO_A3 && feature.properties.ISO_A3 !== "-99" ? feature.properties.ISO_A3 : null,
      adm0A3: feature.properties.ADM0_A3 ?? key,
      boundaryNote: boundaryNote(feature),
      aliases: [...new Set(aliases)],
      polygons: parsed.polygons,
      geometry: feature.geometry ?? {},
      crossesAntimeridianOrPole: crosses,
      ringCount: parsed.ringCount,
      coordinateCount: parsed.coordinateCount,
      valid: parsed.polygons.length > 0 && !parsed.issues.some((issue) => issue.includes("unsupported") || issue.includes("no valid")),
      validationIssues: parsed.issues,
      feature,
    };
  }).sort((a, b) => a.key.localeCompare(b.key));
}

function unwrapRing(ring: Ring, referenceLng: number): [number, number][] {
  if (ring.length === 0) return [];
  const output: [number, number][] = [];
  const firstDelta = normalizeLongitude(ring[0][0] - referenceLng);
  let x = firstDelta;
  output.push([x, ring[0][1]]);
  for (let index = 1; index < ring.length; index += 1) {
    let delta = ring[index][0] - ring[index - 1][0];
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    x += delta;
    output.push([x, ring[index][1]]);
  }
  return output;
}

function pointInRing(lat: number, lng: number, ring: Ring): boolean {
  const unwrapped = unwrapRing(ring, lng);
  let inside = false;
  for (let index = 0, previous = unwrapped.length - 1; index < unwrapped.length; previous = index, index += 1) {
    const [xi, yi] = unwrapped[index];
    const [xj, yj] = unwrapped[previous];
    const intersects = (yi > lat) !== (yj > lat);
    if (intersects) {
      const xIntersection = xi + ((lat - yi) * (xj - xi)) / (yj - yi);
      if (xIntersection > 0) inside = !inside;
    }
  }
  return inside;
}

function pointInPreparedPolygon(lat: number, lng: number, polygon: PreparedPolygon): boolean {
  const bbox = polygon.bbox;
  if (!bbox.longitudeWrapUnsafe && (lat < bbox.minLat - 1e-9 || lat > bbox.maxLat + 1e-9 || lng < bbox.minLng - 1e-9 || lng > bbox.maxLng + 1e-9)) return false;
  if (polygon.rings.length === 0 || !pointInRing(lat, lng, polygon.rings[0])) return false;
  for (const hole of polygon.rings.slice(1)) {
    if (pointInRing(lat, lng, hole)) return false;
  }
  return true;
}

/** Return all Natural Earth admin-0 features containing the coordinate. Overlaps remain explicit. */
export function locateCountryFeatures(lat: number, lng: number, prepared: PreparedNaturalEarthCountry[]): PreparedNaturalEarthCountry[] {
  if (!validCoordinate(lat, lng)) return [];
  return prepared
    .filter((country) => country.polygons.some((polygon) => pointInPreparedPolygon(lat, lng, polygon)))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function metadataMatches(countryText: string, prepared: PreparedNaturalEarthCountry[]): PreparedNaturalEarthCountry[] {
  const key = canonicalEventCountryKey(countryText);
  if (!key) return [];
  return prepared.filter((country) => country.aliases.includes(key)).sort((a, b) => a.key.localeCompare(b.key));
}

function breakForCount(count: number): CountryChoroplethBreak {
  const found = COUNTRY_CHOROPLETH_BREAKS.find((item) => count >= item.min && (item.max === null || count <= item.max));
  return found ?? COUNTRY_CHOROPLETH_BREAKS[0];
}

function emptyVerificationCounts(): Record<UnifiedVerificationState, number> {
  return {
    unconfirmed: 0,
    "single-source": 0,
    corroborated: 0,
    "confirmed-authoritative": 0,
    contested: 0,
    corrected: 0,
    retracted: 0,
    inferred: 0,
    contextual: 0,
    "not-applicable": 0,
    unknown: 0,
  };
}

function emptyCasualties(): CountryCasualtyUncertaintySummary {
  return {
    reportedKilledBestOrPoint: 0,
    ucdpLowTotal: 0,
    ucdpBestTotal: 0,
    ucdpHighTotal: 0,
    ucdpRangeRecordCount: 0,
    ucdpUncertaintyWidenedRecordCount: 0,
    casualtyPositiveRecordCount: 0,
    casualtyUnknownOrZeroAmbiguityNote: "legacy rows do not distinguish a true zero from an unknown/not-supplied casualty value; sums are publisher-reported evidence, never verified totals",
    reportedDisplacedSum: 0,
    displacementPositiveRecordCount: 0,
    displacementAdditivityNote: "displacement values are summed only as report magnitudes; they may double-count people or represent non-additive stocks/flow periods, so this is never a verified displaced-population total",
  };
}

function sphericalCentroid(events: ConflictEvent[]): { lat: number; lng: number } | null {
  let x = 0;
  let y = 0;
  let z = 0;
  let count = 0;
  for (const event of events) {
    if (!validCoordinate(event.lat, event.lng)) continue;
    const lat = event.lat * Math.PI / 180;
    const lng = event.lng * Math.PI / 180;
    x += Math.cos(lat) * Math.cos(lng);
    y += Math.cos(lat) * Math.sin(lng);
    z += Math.sin(lat);
    count += 1;
  }
  if (!count) return null;
  const length = Math.max(1e-12, Math.hypot(x, y, z));
  return {
    lat: Math.asin(z / length) * 180 / Math.PI,
    lng: normalizeLongitude(Math.atan2(y, x) * 180 / Math.PI),
  };
}

function featureFallbackCentroid(country: PreparedNaturalEarthCountry): { lat: number; lng: number } {
  const positions = country.polygons.flatMap((polygon) => polygon.rings[0] ?? []);
  const events = positions.map(([lng, lat], index) => ({ lat, lng, id: String(index) }) as ConflictEvent);
  return sphericalCentroid(events) ?? { lat: 0, lng: 0 };
}

function validIncidentContract(event: ConflictEvent): boolean {
  return Boolean(event && typeof event.id === "string" && event.id.length > 0 && typeof event.title === "string" && Number.isFinite(event.occurredAt));
}

/**
 * Build the deterministic choropleth. `events` must already be the exact filtered and, when active,
 * playback-scoped population. The function never samples, clusters away, or fabricates incidents.
 */
export function buildCountryIncidentChoropleth(
  events: ConflictEvent[],
  boundaryFeatures: NaturalEarthCountryFeature[],
  options: {
    playbackFrame?: { start: number; endExclusive: number; mode: string } | null;
  } = {},
): CountryChoroplethModel {
  const prepared = prepareNaturalEarthCountries(boundaryFeatures);
  const summaries = new Map<string, CountryIncidentSummary>();
  for (const country of prepared) {
    const zero = breakForCount(0);
    summaries.set(country.key, {
      key: country.key,
      neutralName: country.neutralName,
      adminName: country.adminName,
      featureType: country.featureType,
      iso3: country.iso3,
      adm0A3: country.adm0A3,
      boundaryNote: country.boundaryNote,
      incidentCount: 0,
      colorBreakIndex: zero.index,
      color: zero.color,
      capRgba: zero.capRgba,
      exactCountLabel: zero.label,
      pointPrecisionCount: 0,
      subnationalPrecisionCount: 0,
      metadataFallbackCount: 0,
      lowPrecisionAttributionCount: 0,
      boundaryDisambiguatedCount: 0,
      countryOnlyUncertainCount: 0,
      matchedEvidenceCount: 0,
      verificationStateCounts: emptyVerificationCounts(),
      corroboratedCount: 0,
      confirmedAuthoritativeCount: 0,
      contestedCount: 0,
      multiFamilyIncidentCount: 0,
      independentFamilyEvidenceCount: 0,
      publisherVerifiedFlagCount: 0,
      casualties: emptyCasualties(),
      earliestOccurredAt: null,
      latestOccurredAt: null,
      temporalPrecisionCounts: { second: 0, day: 0, range: 0, unresolved: 0 },
      focusLat: featureFallbackCentroid(country).lat,
      focusLng: featureFallbackCentroid(country).lng,
      events: [],
      countryOnlyEvents: [],
      assignmentMethods: {
        geometry: 0,
        "geometry-metadata-disambiguated": 0,
        "metadata-coordinate-unmatched": 0,
        "low-precision-corroborated": 0,
        "country-only-metadata": 0,
      },
      theaterCounts: {},
      overclaimingNotice: "Count colors describe recorded, filtered incident evidence attributable to this source admin-0 feature at country scale; low-precision and country-only attribution remains uncertain and is decomposed in inspection. They do not mean violence occurred uniformly across the feature, do not measure intensity/severity, and zero is absence of matched records in this scope rather than proof of no violence.",
    });
  }

  const exclusions: CountryIncidentExclusion[] = [];
  let contractValid = 0;
  const addToSummary = (event: ConflictEvent, country: PreparedNaturalEarthCountry, method: CountryAssignmentMethod, countryOnly: boolean) => {
    const summary = summaries.get(country.key);
    if (!summary) return;
    summary.matchedEvidenceCount += 1;
    summary.assignmentMethods[method] += 1;
    summary.incidentCount += 1;
    summary.events.push(event);
    if (countryOnly) {
      summary.countryOnlyUncertainCount += 1;
      summary.countryOnlyEvents.push(event);
    } else {
      const spatial = classifyIncidentSpatialPrecision(event);
      if (spatial.precisionClass === "point") summary.pointPrecisionCount += 1;
      else if (spatial.scaleRank <= 2) summary.subnationalPrecisionCount += 1;
      else summary.lowPrecisionAttributionCount += 1;
    }
    if (method === "metadata-coordinate-unmatched") summary.metadataFallbackCount += 1;
    if (method === "geometry-metadata-disambiguated") summary.boundaryDisambiguatedCount += 1;

    const assessment = getIncidentEvidenceAssessment(event);
    summary.verificationStateCounts[assessment.state] += 1;
    if (assessment.state === "corroborated") summary.corroboratedCount += 1;
    if (assessment.state === "confirmed-authoritative") summary.confirmedAuthoritativeCount += 1;
    if (assessment.state === "contested") summary.contestedCount += 1;
    if ((event.incident?.independentFamilyCount ?? 1) >= 2) summary.multiFamilyIncidentCount += 1;
    summary.independentFamilyEvidenceCount += Math.max(1, event.incident?.independentFamilyCount ?? 1);
    if (event.verified) summary.publisherVerifiedFlagCount += 1;

    const casualties = summary.casualties;
    casualties.reportedKilledBestOrPoint += Math.max(0, event.killed || 0);
    if ((event.killed || 0) > 0 || (event.countedCasualties || 0) > 0) casualties.casualtyPositiveRecordCount += 1;
    if (event.ucdp) {
      casualties.ucdpLowTotal += Math.max(0, event.ucdp.low ?? 0);
      casualties.ucdpBestTotal += Math.max(0, event.ucdp.best ?? 0);
      casualties.ucdpHighTotal += Math.max(0, event.ucdp.high ?? 0);
      if (event.ucdp.low !== null && event.ucdp.best !== null && event.ucdp.high !== null) casualties.ucdpRangeRecordCount += 1;
      if ((event.ucdp.high ?? 0) > (event.ucdp.low ?? 0)) casualties.ucdpUncertaintyWidenedRecordCount += 1;
    }
    casualties.reportedDisplacedSum += Math.max(0, event.displaced || 0);
    if ((event.displaced || 0) > 0) casualties.displacementPositiveRecordCount += 1;

    const occurrence = resolveIncidentOccurrenceWindow(event);
    if (occurrence) {
      summary.temporalPrecisionCounts[occurrence.precision] += 1;
      summary.earliestOccurredAt = summary.earliestOccurredAt === null ? occurrence.start : Math.min(summary.earliestOccurredAt, occurrence.start);
      summary.latestOccurredAt = summary.latestOccurredAt === null ? occurrence.endExclusive : Math.max(summary.latestOccurredAt, occurrence.endExclusive);
    } else {
      summary.temporalPrecisionCounts.unresolved += 1;
      summary.earliestOccurredAt = summary.earliestOccurredAt === null ? event.occurredAt : Math.min(summary.earliestOccurredAt, event.occurredAt);
      summary.latestOccurredAt = summary.latestOccurredAt === null ? event.occurredAt : Math.max(summary.latestOccurredAt, event.occurredAt);
    }
    summary.theaterCounts[event.theater] = (summary.theaterCounts[event.theater] ?? 0) + 1;
  };

  for (const event of events) {
    const spatial = validIncidentContract(event) ? classifyIncidentSpatialPrecision(event) : null;
    if (!validIncidentContract(event)) {
      exclusions.push({ eventId: typeof event?.id === "string" ? event.id : "missing-id", reason: "invalid-incident-contract", precisionClass: "invalid", detail: "incident id/title/occurrence metadata is malformed" });
      continue;
    }
    contractValid += 1;
    if (!validCoordinate(event.lat, event.lng)) {
      exclusions.push({ eventId: event.id, reason: "invalid-coordinate", precisionClass: spatial?.precisionClass ?? "invalid", detail: `stored coordinate ${event.lat},${event.lng} is impossible or missing` });
      continue;
    }
    if (!spatial) continue;
    if (spatial.precisionClass === "offshore-airspace") {
      exclusions.push({ eventId: event.id, reason: "offshore-airspace-not-admin0", precisionClass: spatial.precisionClass, detail: "publisher class is international waters/airspace, so no admin-0 feature is inferred" });
      continue;
    }
    if (spatial.precisionClass === "country") {
      const matches = metadataMatches(event.country, prepared);
      if (matches.length === 1) {
        addToSummary(event, matches[0], "country-only-metadata", true);
      } else {
        exclusions.push({
          eventId: event.id,
          reason: matches.length > 1 ? "boundary-ambiguous" : "no-boundary-or-metadata-match",
          precisionClass: spatial.precisionClass,
          detail: matches.length > 1 ? "country-only metadata matches multiple source features" : `country-only metadata '${event.country}' does not match exactly one Natural Earth feature alias`,
        });
      }
      continue;
    }

    const geometryMatches = locateCountryFeatures(event.lat, event.lng, prepared);
    const textMatches = metadataMatches(event.country, prepared);
    if (spatial.scaleRank >= 3 || spatial.precisionClass === "coarse" || spatial.precisionClass === "unknown") {
      const corroborated = geometryMatches.length === 1 && textMatches.some((country) => country.key === geometryMatches[0].key);
      if (corroborated) {
        addToSummary(event, geometryMatches[0], "low-precision-corroborated", false);
      } else if (textMatches.length === 1) {
        addToSummary(event, textMatches[0], "metadata-coordinate-unmatched", false);
      } else {
        exclusions.push({
          eventId: event.id,
          reason: geometryMatches.length > 1 || textMatches.length > 1 ? "boundary-ambiguous" : "no-boundary-or-metadata-match",
          precisionClass: spatial.precisionClass,
          detail: "low-precision record lacks a unique admin-0 metadata attribution corroborated by source geometry",
        });
      }
      continue;
    }
    if (geometryMatches.length === 1) {
      addToSummary(event, geometryMatches[0], "geometry", false);
      continue;
    }
    if (geometryMatches.length > 1) {
      const disambiguated = geometryMatches.filter((country) => textMatches.some((match) => match.key === country.key));
      if (disambiguated.length === 1) {
        addToSummary(event, disambiguated[0], "geometry-metadata-disambiguated", false);
      } else {
        exclusions.push({ eventId: event.id, reason: "boundary-ambiguous", precisionClass: spatial.precisionClass, detail: `coordinate is inside ${geometryMatches.length} overlapping/disputed source geometries and metadata does not uniquely disambiguate` });
      }
      continue;
    }
    if (textMatches.length === 1) {
      addToSummary(event, textMatches[0], "metadata-coordinate-unmatched", false);
    } else {
      exclusions.push({
        eventId: event.id,
        reason: textMatches.length > 1 ? "boundary-ambiguous" : "no-boundary-or-metadata-match",
        precisionClass: spatial.precisionClass,
        detail: textMatches.length > 1 ? "incident country metadata matches multiple source features" : `coordinate is outside all source geometries and country metadata '${event.country}' does not uniquely match`,
      });
    }
  }

  const totals: CountryChoroplethTotals = {
    boundaryFeatureCount: prepared.length,
    validBoundaryFeatureCount: prepared.filter((country) => country.valid).length,
    invalidBoundaryFeatureCount: prepared.filter((country) => !country.valid).length,
    inputEventCount: events.length,
    contractValidEventCount: contractValid,
    spatiallyAttributableCount: 0,
    pointPrecisionCount: 0,
    subnationalPrecisionCount: 0,
    countryOnlyUncertainCount: 0,
    metadataFallbackCount: 0,
    lowPrecisionAttributionCount: 0,
    boundaryDisambiguatedCount: 0,
    matchedEvidenceCount: 0,
    excludedEventCount: exclusions.length,
    exclusionCounts: {
      "invalid-coordinate": 0,
      "invalid-incident-contract": 0,
      "coarse-or-unknown-spatial-precision": 0,
      "offshore-airspace-not-admin0": 0,
      "boundary-ambiguous": 0,
      "no-boundary-or-metadata-match": 0,
    },
    countriesWithPositiveColorCount: 0,
    countriesWithCountryOnlyUncertainty: 0,
    maxCountryIncidentCount: 0,
  };
  for (const exclusion of exclusions) totals.exclusionCounts[exclusion.reason] += 1;

  let earliest: number | null = null;
  let latest: number | null = null;
  for (const event of events) {
    if (!Number.isFinite(event.occurredAt)) continue;
    earliest = earliest === null ? event.occurredAt : Math.min(earliest, event.occurredAt);
    latest = latest === null ? event.occurredAt : Math.max(latest, event.occurredAt);
  }

  const polygons: CountryChoroplethPolygonDatum[] = [];
  for (const country of prepared) {
    const summary = summaries.get(country.key);
    if (!summary) continue;
    const colorBreak = breakForCount(summary.incidentCount);
    summary.colorBreakIndex = colorBreak.index;
    summary.color = colorBreak.color;
    summary.capRgba = colorBreak.capRgba;
    summary.exactCountLabel = colorBreak.label;
    summary.events.sort((a, b) => (b.occurredAt - a.occurredAt) || a.id.localeCompare(b.id));
    summary.countryOnlyEvents.sort((a, b) => (b.occurredAt - a.occurredAt) || a.id.localeCompare(b.id));
    const centroid = sphericalCentroid(summary.events) ?? featureFallbackCentroid(country);
    summary.focusLat = centroid.lat;
    summary.focusLng = centroid.lng;
    totals.spatiallyAttributableCount += summary.incidentCount;
    totals.pointPrecisionCount += summary.pointPrecisionCount;
    totals.subnationalPrecisionCount += summary.subnationalPrecisionCount;
    totals.countryOnlyUncertainCount += summary.countryOnlyUncertainCount;
    totals.metadataFallbackCount += summary.metadataFallbackCount;
    totals.lowPrecisionAttributionCount += summary.lowPrecisionAttributionCount;
    totals.boundaryDisambiguatedCount += summary.boundaryDisambiguatedCount;
    totals.matchedEvidenceCount += summary.matchedEvidenceCount;
    if (summary.incidentCount > 0) totals.countriesWithPositiveColorCount += 1;
    if (summary.countryOnlyUncertainCount > 0) totals.countriesWithCountryOnlyUncertainty += 1;
    totals.maxCountryIncidentCount = Math.max(totals.maxCountryIncidentCount, summary.incidentCount);
    polygons.push({ key: country.key, __id: `natural-earth-admin0-${country.key}`, geometry: country.geometry, feature: country.feature, summary });
  }

  return {
    schemaVersion: COUNTRY_CHOROPLETH_SCHEMA_VERSION,
    polygons,
    countryByKey: summaries,
    totals,
    exclusions,
    breaks: COUNTRY_CHOROPLETH_BREAKS,
    colorBinding: COUNTRY_CHOROPLETH_COLOR_BINDING,
    neutralityNotice: NATURAL_EARTH_NEUTRALITY_NOTICE,
    boundarySource: {
      label: "Natural Earth Admin-0 Countries",
      artifactPath: "data/ne_110m_admin_0_countries.geojson",
      publisher: "Natural Earth / nvkelso natural-earth-vector project",
      license: "public domain per Natural Earth terms; attribution retained as provenance practice",
      scale: "1:110m simplified reference geometry",
      neutralityNotice: NATURAL_EARTH_NEUTRALITY_NOTICE,
    },
    temporalScope: {
      playbackActive: Boolean(options.playbackFrame),
      playbackMode: options.playbackFrame?.mode ?? null,
      playbackStart: options.playbackFrame?.start ?? null,
      playbackEndExclusive: options.playbackFrame?.endExclusive ?? null,
      earliestOccurredAt: earliest,
      latestOccurredAt: latest,
    },
  };
}

export function countryChoroplethTooltip(summary: CountryIncidentSummary, playbackActive: boolean): string {
  const scope = playbackActive ? "playback-frame filtered evidence" : "filtered evidence";
  const verificationLine = (Object.entries(summary.verificationStateCounts) as [UnifiedVerificationState, number][])
    .filter(([, count]) => count > 0)
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .map(([state, count]) => `${state} ${count}`)
    .join(" · ") || "no matched verification states";
  return [
    `${summary.neutralName}: exactly ${summary.incidentCount} spatially attributable incident${summary.incidentCount === 1 ? "" : "s"} in current ${scope}`,
    `point precision ${summary.pointPrecisionCount} · other subnational ${summary.subnationalPrecisionCount} · country-only uncertain ${summary.countryOnlyUncertainCount} · low-precision attribution ${summary.lowPrecisionAttributionCount} · metadata fallback ${summary.metadataFallbackCount}`,
    `verification states: ${verificationLine} · multi-family ${summary.multiFamilyIncidentCount} · contested ${summary.contestedCount}`,
    `reported killed best/point sum ${summary.casualties.reportedKilledBestOrPoint}; UCDP low/best/high ${summary.casualties.ucdpLowTotal}/${summary.casualties.ucdpBestTotal}/${summary.casualties.ucdpHighTotal} across interval records; displacement report sum ${summary.casualties.reportedDisplacedSum} — none are verified additive totals`,
    "Click opens exact underlying incidents. Color does not assert uniform violence across this admin-0 geometry.",
  ].join("\n");
}
