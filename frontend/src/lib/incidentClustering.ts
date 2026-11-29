import { cellToLatLng, cellToParent, getHexagonEdgeLengthAvg, latLngToCell, UNITS } from "h3-js";
import type { CategoryGroup, ConflictEvent, ConflictSourceFamily, SeverityKey, UnifiedVerificationState } from "@/types/conflict";
import { resolveIncidentOccurrenceWindow } from "@/lib/incidentTime";
import { classifyIncidentSpatialPrecision, type IncidentSpatialPrecisionClass } from "@/lib/spatialPrecision";

/**
 * Deterministic zoom-aware H3 incident aggregation (catalog batch 23).
 *
 * The input population is always the already-filtered/playback-lensed incident array. This
 * module never drops or samples that population: every indexable incident belongs to exactly
 * one H3 cell glyph at the selected resolution. Non-indexable/malformed coordinates are never
 * repositioned or fabricated: they are excluded from spatial glyphs and disclosed exactly as
 * unassignable integrity omissions while remaining in filter/playback/export state. H3 is supplied by the repository's existing `h3-js` dependency
 * (the same package already used for gpsjam.org cell boundaries), so no new dependency or
 * custom grid semantics are introduced. Critical-severity incidents are exempt from absorption
 * and remain one-to-one singleton glyphs at every zoom; cluster badges therefore count their
 * exact aggregated non-critical members, with same-cell critical exemptions disclosed separately.
 *
 * Determinism contract: H3 assignment is camera-independent; members are canonically sorted
 * before fixed-precision floating-point accumulation; weighted centroids use a spherical
 * unit-vector mean (not a longitude average, so antimeridian and polar membership do not
 * jitter or reverse); glyph ordering has explicit tie-breaks; and hierarchy decomposition is
 * the native H3 parent relation. Input arrays are immutable by the same contract used by the
 * rest of the globe renderer.
 */

export const INCIDENT_CLUSTER_ALGORITHM_VERSION = "h3-zoom-membership-v1";
export const INCIDENT_CLUSTER_MIN_RESOLUTION = 1;
export const INCIDENT_CLUSTER_MAX_RESOLUTION = 5;
export const INCIDENT_CLUSTER_RESOLUTIONS = [1, 2, 3, 4, 5] as const;
export type IncidentClusterResolution = typeof INCIDENT_CLUSTER_RESOLUTIONS[number];

/** Explicit raw-point threshold disclosed in the UI. At 200 or fewer filtered incidents, no aggregation occurs. */
export const INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD = 200;

/** Critical incidents remain individually inspectable at every zoom rather than being absorbed into aggregates. */
export const INCIDENT_CLUSTER_CRITICAL_EXEMPTION = true;

/**
 * Globe altitude bands for native H3 resolution selection. These bands are independent of the
 * broader detail-level caps and are chosen so the finest band remains reachable with the
 * configured controls.minDistance. Click expansion targets the midpoint of the next band.
 */
export function incidentClusterResolutionForAltitude(altitude: number): IncidentClusterResolution {
  if (!Number.isFinite(altitude)) return 1;
  if (altitude >= 1.35) return 1;
  if (altitude >= 0.72) return 2;
  if (altitude >= 0.42) return 3;
  if (altitude >= 0.26) return 4;
  return 5;
}

export const INCIDENT_CLUSTER_BAND_LABEL = "H3 r1 altitude ≥1.35 · r2 0.72–<1.35 · r3 0.42–<0.72 · r4 0.26–<0.42 · r5 <0.26";

const EXPANSION_ALTITUDE: Record<IncidentClusterResolution, number | null> = {
  1: 0.95,
  2: 0.55,
  3: 0.32,
  4: 0.21,
  5: null,
};

export interface IncidentClusterExpansionTarget {
  resolution: IncidentClusterResolution;
  altitude: number;
}

/** Predictable click expansion: one native H3 resolution finer, never a screen-space recluster. */
export function incidentClusterExpansionTarget(resolution: IncidentClusterResolution): IncidentClusterExpansionTarget | null {
  if (resolution >= INCIDENT_CLUSTER_MAX_RESOLUTION) return null;
  const next = (resolution + 1) as IncidentClusterResolution;
  const altitude = EXPANSION_ALTITUDE[resolution];
  return altitude === null ? null : { resolution: next, altitude };
}

export const INCIDENT_CLUSTER_RADIUS_BINDING = {
  formula: "radius = min(0.18, 0.065 + sqrt(exactCount - 1) × 0.016) globe-radius units",
  min: 0.065,
  coefficient: 0.016,
  max: 0.18,
} as const;

export function incidentClusterRadius(count: number): number {
  const exactCount = Math.max(2, Math.floor(count));
  return Math.min(
    INCIDENT_CLUSTER_RADIUS_BINDING.max,
    INCIDENT_CLUSTER_RADIUS_BINDING.min + Math.sqrt(exactCount - 1) * INCIDENT_CLUSTER_RADIUS_BINDING.coefficient,
  );
}

export function incidentClusterNominalEdgeKm(resolution: IncidentClusterResolution): number {
  return getHexagonEdgeLengthAvg(resolution, UNITS.km);
}

export interface IncidentClusterCategoryCount {
  category: string;
  categoryGroup: CategoryGroup;
  count: number;
}

export interface IncidentClusterPrecisionCount {
  precisionClass: IncidentSpatialPrecisionClass;
  count: number;
}

export interface IncidentCluster {
  key: string;
  cell: string;
  resolution: IncidentClusterResolution;
  parentCell: string | null;
  lat: number;
  lng: number;
  /** Exact number of filtered input incidents contained in this H3 cell. Never sampled or capped. */
  count: number;
  members: ConflictEvent[];
  memberIds: string[];
  severityCounts: Record<SeverityKey, number>;
  maxSeverity: SeverityKey;
  criticalCount: number;
  highCount: number;
  categoryComposition: IncidentClusterCategoryCount[];
  sourceFamilyCounts: Partial<Record<ConflictSourceFamily, number>>;
  verifiedCount: number;
  unverifiedCount: number;
  corroboratedCount: number;
  contestedCount: number;
  /** Exact unified taxonomy distribution for members carrying batch-24 assessments; legacy/unassessed members count as unknown. */
  verificationStateCounts: Record<UnifiedVerificationState, number>;
  precisionComposition: IncidentClusterPrecisionCount[];
  /** Members whose source spatial semantics require uncertainty/reference geometry. */
  spatiallyUncertainCount: number;
  /** Province/linear/country/offshore/coarse/unknown scale-rank ≥3 members. */
  coarseSpatialCount: number;
  /** Critical incidents assigned to the same H3 cell but deliberately rendered as exempt singletons. */
  exemptCriticalCount: number;
  unknownSpatialCount: number;
  temporalUncertaintyCount: number;
  earliestOccurredAt: number | null;
  latestOccurredAt: number | null;
  killed: number;
  displaced: number;
  maxIntensity: number;
  nominalEdgeKm: number;
}

export interface IncidentEventGlyph {
  glyphKind: "event";
  key: string;
  id: string;
  lat: number;
  lng: number;
  intensity: number;
  occurredAt: number;
  representedEventCount: 1;
  event: ConflictEvent;
  cell: string | null;
  resolution: IncidentClusterResolution | null;
  tieKey: string;
}

export interface IncidentClusterGlyph {
  glyphKind: "cluster";
  key: string;
  id: string;
  lat: number;
  lng: number;
  intensity: number;
  occurredAt: number;
  representedEventCount: number;
  cluster: IncidentCluster;
  cell: string;
  resolution: IncidentClusterResolution;
  tieKey: string;
}

export type IncidentRenderGlyph = IncidentEventGlyph | IncidentClusterGlyph;

export interface IncidentGlyphFrame {
  algorithmVersion: string;
  clusteringActive: boolean;
  resolution: IncidentClusterResolution | null;
  inputEventCount: number;
  glyphs: IncidentRenderGlyph[];
  clusters: IncidentCluster[];
  glyphsByEventId: ReadonlyMap<string, IncidentRenderGlyph[]>;
  clusterGlyphCount: number;
  singletonGlyphCount: number;
  clusteredEventCount: number;
  unassignableEventCount: number;
  exemptCriticalEventCount: number;
  representedEventCount: number;
  maximumClusterCount: number;
}

export interface IncidentClusterModel {
  algorithmVersion: string;
  inputEventCount: number;
  rawThreshold: number;
  invalidCoordinateCount: number;
  indexableEventCount: number;
  rawFrame: IncidentGlyphFrame;
  frames: Record<IncidentClusterResolution, IncidentGlyphFrame>;
}

const SEVERITY_RANK: Record<SeverityKey, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const UNIFIED_STATES_FOR_CLUSTERING: UnifiedVerificationState[] = [
  "unconfirmed",
  "single-source",
  "corroborated",
  "confirmed-authoritative",
  "contested",
  "corrected",
  "retracted",
  "inferred",
  "contextual",
  "not-applicable",
  "unknown",
];

interface IncidentH3Assignment {
  cells: Record<IncidentClusterResolution, string> | null;
}

const assignmentCache = new WeakMap<ConflictEvent, IncidentH3Assignment>();
const modelCache = new WeakMap<readonly ConflictEvent[], IncidentClusterModel>();

function normalizeLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function h3AssignmentFor(event: ConflictEvent): IncidentH3Assignment {
  const cached = assignmentCache.get(event);
  if (cached) return cached;
  let assignment: IncidentH3Assignment = { cells: null };
  if (
    Number.isFinite(event.lat)
    && Number.isFinite(event.lng)
    && event.lat >= -90
    && event.lat <= 90
  ) {
    try {
      const fine = latLngToCell(event.lat, normalizeLongitude(event.lng), INCIDENT_CLUSTER_MAX_RESOLUTION);
      assignment = {
        cells: {
          1: cellToParent(fine, 1),
          2: cellToParent(fine, 2),
          3: cellToParent(fine, 3),
          4: cellToParent(fine, 4),
          5: fine,
        },
      };
    } catch {
      assignment = { cells: null };
    }
  }
  assignmentCache.set(event, assignment);
  return assignment;
}

/** True only when the source coordinate can be assigned to H3 without fabrication. */
export function incidentHasH3AssignableCoordinates(event: ConflictEvent): boolean {
  return Boolean(h3AssignmentFor(event).cells);
}

function finiteNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function compareCanonicalEvents(a: ConflictEvent, b: ConflictEvent): number {
  return a.id.localeCompare(b.id)
    || (finiteNumber(a.occurredAt) - finiteNumber(b.occurredAt))
    || (finiteNumber(a.lat) - finiteNumber(b.lat))
    || (finiteNumber(normalizeLongitude(a.lng)) - finiteNumber(normalizeLongitude(b.lng)))
    || a.title.localeCompare(b.title)
    || a.category.localeCompare(b.category)
    || a.severity.localeCompare(b.severity);
}

function eventTieKey(event: ConflictEvent): string {
  return [
    event.id,
    event.occurredAt,
    event.lat,
    normalizeLongitude(event.lng),
    event.title,
    event.category,
    event.severity,
  ].map((value) => String(value)).join("|");
}

function increment<T extends string>(target: Partial<Record<T, number>>, key: T): void {
  target[key] = (target[key] ?? 0) + 1;
}

function sphericalWeightedCentroid(members: readonly ConflictEvent[], cell: string): { lat: number; lng: number } {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const event of members) {
    const lat = event.lat * Math.PI / 180;
    const lng = normalizeLongitude(event.lng) * Math.PI / 180;
    const cosLat = Math.cos(lat);
    x += cosLat * Math.cos(lng);
    y += cosLat * Math.sin(lng);
    z += Math.sin(lat);
  }
  const magnitude = Math.sqrt(x * x + y * y + z * z);
  if (!Number.isFinite(magnitude) || magnitude < 1e-12) {
    const [lat, lng] = cellToLatLng(cell);
    return { lat, lng };
  }
  x /= magnitude;
  y /= magnitude;
  z /= magnitude;
  const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI;
  const lng = Math.atan2(y, x) * 180 / Math.PI;
  return { lat, lng: normalizeLongitude(lng) };
}

function summarizeCluster(cell: string, resolution: IncidentClusterResolution, inputMembers: readonly ConflictEvent[], exemptCriticalCount = 0): IncidentCluster {
  const members = [...inputMembers].sort(compareCanonicalEvents);
  const severityCounts: Record<SeverityKey, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  const categoryCounts = new Map<string, IncidentClusterCategoryCount>();
  const sourceFamilyCounts: Partial<Record<ConflictSourceFamily, number>> = {};
  const precisionCounts = new Map<IncidentSpatialPrecisionClass, number>();
  const verificationStateCounts = {} as Record<UnifiedVerificationState, number>;
  for (const state of UNIFIED_STATES_FOR_CLUSTERING) verificationStateCounts[state] = 0;
  let maxSeverity: SeverityKey = "low";
  let verifiedCount = 0;
  let corroboratedCount = 0;
  let contestedCount = 0;
  let spatiallyUncertainCount = 0;
  let coarseSpatialCount = 0;
  let unknownSpatialCount = 0;
  let temporalUncertaintyCount = 0;
  let earliestOccurredAt: number | null = null;
  let latestOccurredAt: number | null = null;
  let killed = 0;
  let displaced = 0;
  let maxIntensity = 0;

  for (const event of members) {
    severityCounts[event.severity] += 1;
    if (SEVERITY_RANK[event.severity] > SEVERITY_RANK[maxSeverity]) maxSeverity = event.severity;
    const categoryKey = `${event.categoryGroup}|${event.category}`;
    const categoryEntry = categoryCounts.get(categoryKey) ?? { category: event.category, categoryGroup: event.categoryGroup, count: 0 };
    categoryEntry.count += 1;
    categoryCounts.set(categoryKey, categoryEntry);
    increment(sourceFamilyCounts, event.sourceFamily ?? "unknown");
    if (event.verified) verifiedCount += 1;
    if (event.incident?.confidence === "corroborated") corroboratedCount += 1;
    if (event.incident?.confidence === "contested") contestedCount += 1;
    verificationStateCounts[event.evidenceAssessment?.state ?? "unknown"] += 1;

    const spatial = classifyIncidentSpatialPrecision(event);
    precisionCounts.set(spatial.precisionClass, (precisionCounts.get(spatial.precisionClass) ?? 0) + 1);
    if (spatial.requiresUncertaintyGeometry) spatiallyUncertainCount += 1;
    if (spatial.scaleRank >= 3) coarseSpatialCount += 1;
    if (spatial.precisionClass === "unknown") unknownSpatialCount += 1;

    const occurrence = resolveIncidentOccurrenceWindow(event);
    if (occurrence && occurrence.precision !== "second") temporalUncertaintyCount += 1;
    if (Number.isFinite(event.occurredAt)) {
      earliestOccurredAt = earliestOccurredAt === null ? event.occurredAt : Math.min(earliestOccurredAt, event.occurredAt);
      latestOccurredAt = latestOccurredAt === null ? event.occurredAt : Math.max(latestOccurredAt, event.occurredAt);
    }
    if (Number.isFinite(event.killed) && event.killed > 0) killed += event.killed;
    if (Number.isFinite(event.displaced) && event.displaced > 0) displaced += event.displaced;
    if (Number.isFinite(event.intensity)) maxIntensity = Math.max(maxIntensity, event.intensity);
  }

  const centroid = sphericalWeightedCentroid(members, cell);
  const categoryComposition = [...categoryCounts.values()].sort((a, b) =>
    (b.count - a.count)
    || a.categoryGroup.localeCompare(b.categoryGroup)
    || a.category.localeCompare(b.category)
  );
  const precisionComposition = [...precisionCounts.entries()]
    .map(([precisionClass, count]) => ({ precisionClass, count }))
    .sort((a, b) => (b.count - a.count) || a.precisionClass.localeCompare(b.precisionClass));

  return {
    key: `h3:r${resolution}:${cell}`,
    cell,
    resolution,
    parentCell: resolution > INCIDENT_CLUSTER_MIN_RESOLUTION ? cellToParent(cell, resolution - 1) : null,
    lat: centroid.lat,
    lng: centroid.lng,
    count: members.length,
    members,
    memberIds: members.map((event) => event.id),
    severityCounts,
    maxSeverity,
    criticalCount: severityCounts.critical,
    highCount: severityCounts.high,
    categoryComposition,
    sourceFamilyCounts,
    verifiedCount,
    unverifiedCount: members.length - verifiedCount,
    corroboratedCount,
    contestedCount,
    verificationStateCounts,
    precisionComposition,
    spatiallyUncertainCount,
    coarseSpatialCount,
    exemptCriticalCount,
    unknownSpatialCount,
    temporalUncertaintyCount,
    earliestOccurredAt,
    latestOccurredAt,
    killed,
    displaced,
    maxIntensity,
    nominalEdgeKm: incidentClusterNominalEdgeKm(resolution),
  };
}

function glyphTieKeyForCluster(cluster: IncidentCluster): string {
  return `${cluster.key}|${cluster.count}|${cluster.memberIds.join(",")}`;
}

function compareGlyphs(a: IncidentRenderGlyph, b: IncidentRenderGlyph): number {
  return ((b.intensity - a.intensity) || 0)
    || ((b.occurredAt - a.occurredAt) || 0)
    || (b.representedEventCount - a.representedEventCount)
    || a.key.localeCompare(b.key)
    || a.tieKey.localeCompare(b.tieKey);
}

function eventGlyph(event: ConflictEvent, cell: string | null, resolution: IncidentClusterResolution | null): IncidentEventGlyph {
  return {
    glyphKind: "event",
    key: `event:${event.id}`,
    id: event.id,
    lat: event.lat,
    lng: event.lng,
    intensity: finiteNumber(event.intensity),
    occurredAt: finiteNumber(event.occurredAt),
    representedEventCount: 1,
    event,
    cell,
    resolution,
    tieKey: eventTieKey(event),
  };
}

function buildGlyphFrame(
  events: readonly ConflictEvent[],
  resolution: IncidentClusterResolution | null,
  clusteringActive: boolean,
): IncidentGlyphFrame {
  const glyphs: IncidentRenderGlyph[] = [];
  const clusters: IncidentCluster[] = [];
  let unassignableEventCount = 0;

  if (clusteringActive && resolution !== null) {
    const byCell = new Map<string, ConflictEvent[]>();
    const exemptCriticalByCell = new Map<string, number>();
    for (const event of events) {
      const assignment = h3AssignmentFor(event);
      const cell = assignment.cells?.[resolution] ?? null;
      if (!cell) {
        unassignableEventCount += 1;
        continue;
      }
      if (INCIDENT_CLUSTER_CRITICAL_EXEMPTION && event.severity === "critical") {
        exemptCriticalByCell.set(cell, (exemptCriticalByCell.get(cell) ?? 0) + 1);
        glyphs.push(eventGlyph(event, cell, resolution));
        continue;
      }
      const members = byCell.get(cell);
      if (members) members.push(event);
      else byCell.set(cell, [event]);
    }

    for (const cell of [...byCell.keys()].sort()) {
      const members = byCell.get(cell) ?? [];
      if (members.length === 1) {
        glyphs.push(eventGlyph(members[0], cell, resolution));
      } else {
        const cluster = summarizeCluster(cell, resolution, members, exemptCriticalByCell.get(cell) ?? 0);
        clusters.push(cluster);
        glyphs.push({
          glyphKind: "cluster",
          key: cluster.key,
          id: cluster.key,
          lat: cluster.lat,
          lng: cluster.lng,
          intensity: cluster.maxIntensity,
          occurredAt: cluster.latestOccurredAt ?? 0,
          representedEventCount: cluster.count,
          cluster,
          cell,
          resolution,
          tieKey: glyphTieKeyForCluster(cluster),
        });
      }
    }
  } else {
    for (const event of events) {
      if (!h3AssignmentFor(event).cells) {
        unassignableEventCount += 1;
        continue;
      }
      glyphs.push(eventGlyph(event, null, null));
    }
  }

  glyphs.sort(compareGlyphs);
  clusters.sort((a, b) =>
    (b.maxIntensity - a.maxIntensity)
    || ((b.latestOccurredAt ?? 0) - (a.latestOccurredAt ?? 0))
    || (b.count - a.count)
    || a.key.localeCompare(b.key)
  );

  const mutableGlyphsByEventId = new Map<string, IncidentRenderGlyph[]>();
  for (const glyph of glyphs) {
    if (glyph.glyphKind === "event") {
      const list = mutableGlyphsByEventId.get(glyph.event.id) ?? [];
      list.push(glyph);
      mutableGlyphsByEventId.set(glyph.event.id, list);
    } else {
      for (const memberId of glyph.cluster.memberIds) {
        const list = mutableGlyphsByEventId.get(memberId) ?? [];
        list.push(glyph);
        mutableGlyphsByEventId.set(memberId, list);
      }
    }
  }

  const clusteredEventCount = clusters.reduce((sum, cluster) => sum + cluster.count, 0);
  const exemptCriticalEventCount = clusteringActive ? glyphs.reduce((sum, glyph) => sum + (glyph.glyphKind === "event" && glyph.event.severity === "critical" && glyph.cell ? 1 : 0), 0) : 0;
  const representedEventCount = glyphs.reduce((sum, glyph) => sum + glyph.representedEventCount, 0);
  return {
    algorithmVersion: INCIDENT_CLUSTER_ALGORITHM_VERSION,
    clusteringActive,
    resolution,
    inputEventCount: events.length,
    glyphs,
    clusters,
    glyphsByEventId: mutableGlyphsByEventId,
    clusterGlyphCount: clusters.length,
    singletonGlyphCount: glyphs.length - clusters.length,
    clusteredEventCount,
    unassignableEventCount,
    exemptCriticalEventCount,
    representedEventCount,
    maximumClusterCount: clusters.reduce((maximum, cluster) => Math.max(maximum, cluster.count), 0),
  };
}

/** Builds (or reuses) the immutable all-resolution model for one filtered incident population. */
export function buildIncidentClusterModel(events: readonly ConflictEvent[]): IncidentClusterModel {
  const cached = modelCache.get(events);
  if (cached) return cached;

  let invalidCoordinateCount = 0;
  for (const event of events) if (!h3AssignmentFor(event).cells) invalidCoordinateCount += 1;
  // Resolution frames are lazy: a playback frame normally needs only the current altitude
  // band, while zoom changes compute exactly one additional native-H3 decomposition. H3 cell
  // assignments are already cached per immutable event object, and each materialized frame is
  // cached on the model, so repeated playback/status reads do not re-summarize cells.
  const frameCache = new Map<IncidentClusterResolution, IncidentGlyphFrame>();
  const materializeFrame = (resolution: IncidentClusterResolution): IncidentGlyphFrame => {
    const existing = frameCache.get(resolution);
    if (existing) return existing;
    const frame = buildGlyphFrame(events, resolution, true);
    frameCache.set(resolution, frame);
    return frame;
  };
  const frames = {} as Record<IncidentClusterResolution, IncidentGlyphFrame>;
  for (const resolution of INCIDENT_CLUSTER_RESOLUTIONS) {
    Object.defineProperty(frames, resolution, {
      enumerable: true,
      get: () => materializeFrame(resolution),
    });
  }
  const model: IncidentClusterModel = {
    algorithmVersion: INCIDENT_CLUSTER_ALGORITHM_VERSION,
    inputEventCount: events.length,
    rawThreshold: INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD,
    invalidCoordinateCount,
    indexableEventCount: events.length - invalidCoordinateCount,
    rawFrame: buildGlyphFrame(events, null, false),
    frames,
  };
  modelCache.set(events, model);
  return model;
}

/** Selects the deterministic frame for camera altitude. Below/at 200 filtered incidents, raw points are explicit. */
export function incidentGlyphFrameForAltitude(model: IncidentClusterModel, altitude: number): IncidentGlyphFrame {
  if (model.inputEventCount <= model.rawThreshold) return model.rawFrame;
  return model.frames[incidentClusterResolutionForAltitude(altitude)];
}

/** Fixed-resolution frame used by the non-zooming non-WebGL fallback and deterministic tests. */
export function incidentGlyphFrameForResolution(model: IncidentClusterModel, resolution: IncidentClusterResolution): IncidentGlyphFrame {
  if (model.inputEventCount <= model.rawThreshold) return model.rawFrame;
  return model.frames[resolution];
}

/** Exact represented-source accounting for a glyph-level adaptive selection. */
export function representedIncidentCount(glyphs: readonly IncidentRenderGlyph[]): number {
  return glyphs.reduce((sum, glyph) => sum + glyph.representedEventCount, 0);
}

export function clusterGlyphCount(glyphs: readonly IncidentRenderGlyph[]): number {
  return glyphs.reduce((sum, glyph) => sum + (glyph.glyphKind === "cluster" ? 1 : 0), 0);
}

export function clusteredRepresentationCount(glyphs: readonly IncidentRenderGlyph[]): number {
  return glyphs.reduce((sum, glyph) => sum + (glyph.glyphKind === "cluster" ? glyph.representedEventCount : 0), 0);
}
