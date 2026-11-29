/**
 * Central Godseye layer registry and z-order contract (catalog batch 25).
 *
 * globe.gl does not expose independently nestable instances of most layer types: there is one
 * polygons layer, one shared paths layer, one shared points layer, one particle layer, and one
 * fixed group insertion order inside three-globe. This registry therefore defines the semantic
 * stacking contract rather than pretending that CSS-style arbitrary z-index exists. Globe effects
 * must compose shared-layer arrays in `zOrder` order and must use the documented primitive,
 * blending, opacity, altitude, and interaction-priority constraints. The fixed three-globe group
 * order is retained verbatim below so validation can detect assumptions that the library cannot
 * actually honor.
 */
export const LAYER_REGISTRY_VERSION = "godseye-layer-registry/v1";

export type GodEyeRegistryLayerId =
  | "baseGlobe"
  | "countryChoropleth"
  | "incidentDensity"
  | "countryBorders"
  | "measurementReferences"
  | "incidentUncertainty"
  | "signalArcs"
  | "incidentPoints"
  | "transportContacts"
  | "orbitalAssets"
  | "attentionRings"
  | "theaterLabels"
  | "htmlIncidentBadges";

export type GlobePrimitiveKind =
  | "globe"
  | "polygons"
  | "heatmap"
  | "paths"
  | "arcs"
  | "points"
  | "particles"
  | "rings"
  | "labels"
  | "html"
  | "three-object";

export type LayerBlendMode = "normal-alpha" | "additive" | "opaque";

export interface GodEyeLayerRegistryEntry {
  id: GodEyeRegistryLayerId;
  label: string;
  /** Ascending paint priority: lower is closer to the base globe. Values are contract ordinals, not CSS z-index. */
  zOrder: number;
  primitive: GlobePrimitiveKind;
  /** Fixed three-globe group when one exists. Shared primitives inherit the same structural group position. */
  globeGroup:
    | "globeLayer"
    | "pointsLayer"
    | "arcsLayer"
    | "hexBinLayer"
    | "heatmapsLayer"
    | "polygonsLayer"
    | "hexedPolygonsLayer"
    | "pathsLayer"
    | "tilesLayer"
    | "particlesLayer"
    | "ringsLayer"
    | "labelsLayer"
    | "htmlElementsLayer"
    | "objectsLayer"
    | "customLayer";
  blending: LayerBlendMode;
  /** Contractual opacity model. Exact data-driven alpha remains documented in the layer legend. */
  opacity: string;
  /** Surface-relative altitude contract in globe-radius units. */
  altitude: string;
  interactionPriority: number;
  toggleKey: string | null;
  semantics: string;
  constraints: string[];
}

/**
 * The order is copied from three-globe's fixed layer construction. It is not configurable;
 * semantic ordering inside shared layers must therefore use zOrder plus non-conflicting altitudes.
 */
export const GLOBE_GL_FIXED_GROUP_ORDER = [
  "globeLayer",
  "pointsLayer",
  "arcsLayer",
  "hexBinLayer",
  "heatmapsLayer",
  "polygonsLayer",
  "hexedPolygonsLayer",
  "pathsLayer",
  "tilesLayer",
  "particlesLayer",
  "ringsLayer",
  "labelsLayer",
  "htmlElementsLayer",
  "objectsLayer",
  "customLayer",
] as const;

export const GOD_EYE_LAYER_REGISTRY: readonly GodEyeLayerRegistryEntry[] = [
  {
    id: "baseGlobe",
    label: "Base globe / imagery",
    zOrder: 0,
    primitive: "globe",
    globeGroup: "globeLayer",
    blending: "opaque",
    opacity: "opaque base surface; imagery attribution unchanged",
    altitude: "surface radius 1",
    interactionPriority: 0,
    toggleKey: null,
    semantics: "Geographic rendering surface only; no incident evidence is encoded by the texture.",
    constraints: ["WebGL context required for GPU globe", "satellite imagery remains attributed"],
  },
  {
    id: "countryChoropleth",
    label: "Country evidence choropleth",
    zOrder: 10,
    primitive: "polygons",
    globeGroup: "polygonsLayer",
    blending: "normal-alpha",
    opacity: "constant alpha within each exact count class; never severity/casualty alpha",
    altitude: "flat cap at 0.0022 globe-radius units; altitude is fixed and does not encode count",
    interactionPriority: 10,
    toggleKey: "countryChoropleth",
    semantics: "Exact filtered/playback-scoped spatially attributable incident count by Natural Earth admin-0 source geometry. Zero is an explicit baseline, not zero real-world violence.",
    constraints: [
      "globe.gl supports only Polygon and MultiPolygon GeoJSON geometries",
      "one shared polygons layer exists per globe instance",
      "polygon altitude and side color must not double-encode incident count or any unrelated variable",
      "Natural Earth boundaries are cartographic reference geometry and do not endorse sovereignty claims",
    ],
  },
  {
    id: "incidentDensity",
    label: "Incident density heatmap",
    zOrder: 20,
    primitive: "heatmap",
    globeGroup: "heatmapsLayer",
    blending: "normal-alpha",
    opacity: "density brightness/alpha only; spatial precision and unresolved windows use disclosed weight factors",
    altitude: "base 0.0042, top 0.0168 globe-radius units",
    interactionPriority: 5,
    toggleKey: "density",
    semantics: "Continuous density emphasis of filtered incidents; aggregation/visual weighting never deletes source incidents.",
    constraints: ["heatmap is non-interactive evidence shading", "color does not encode severity or casualties"],
  },
  {
    id: "countryBorders",
    label: "Reference country borders",
    zOrder: 30,
    primitive: "paths",
    globeGroup: "pathsLayer",
    blending: "normal-alpha",
    opacity: "subtle reference alpha; incident-activity intensity may only affect the legacy border emphasis channel already disclosed in the path renderer",
    altitude: "0.004 globe-radius units",
    interactionPriority: 6,
    toggleKey: "borders",
    semantics: "Natural Earth reference linework used for orientation, not legal boundary adjudication.",
    constraints: ["shares the single globe.gl paths layer", "path array composition must follow registry zOrder"],
  },
  {
    id: "measurementReferences",
    label: "Non-incident measurement/reference geometry",
    zOrder: 35,
    primitive: "paths",
    globeGroup: "pathsLayer",
    blending: "normal-alpha",
    opacity: "freshness/evidence currency alpha only, never incident severity",
    altitude: "0.0065–0.012 depending on the documented measurement glyph",
    interactionPriority: 15,
    toggleKey: null,
    semantics: "GNSS cells, connectivity reticles, media/humanitarian/environmental reference geometry; none verify incidents.",
    constraints: ["shares the single globe.gl paths layer", "reference geometry must remain non-footprint language"],
  },
  {
    id: "incidentUncertainty",
    label: "Incident spatial uncertainty geometry",
    zOrder: 40,
    primitive: "paths",
    globeGroup: "pathsLayer",
    blending: "normal-alpha",
    opacity: "fixed caution alpha by geometry treatment; no severity/count encoding",
    altitude: "0.009 globe-radius units",
    interactionPriority: 20,
    toggleKey: null,
    semantics: "Measured or symbolic spatial precision geometry attached to individual incidents.",
    constraints: ["central incident points remain clickable when supplemental geometry is adaptively culled"],
  },
  {
    id: "signalArcs",
    label: "Temporal incident-sequence arcs",
    zOrder: 50,
    primitive: "arcs",
    globeGroup: "arcsLayer",
    blending: "normal-alpha",
    opacity: "severity endpoint color only for incident severity; dashed temporal sequence is non-causal",
    altitude: "0.07–0.24 globe-radius units",
    interactionPriority: 25,
    toggleKey: "signals",
    semantics: "Temporal sequence cues between precise-enough incidents; never movement, routes, or causality.",
    constraints: ["coarse incident spatial classes are excluded"],
  },
  {
    id: "incidentPoints",
    label: "Incident points and H3 exact-count glyphs",
    zOrder: 60,
    primitive: "points",
    globeGroup: "pointsLayer",
    blending: "normal-alpha",
    opacity: "solid markers; severity color and intensity radius channels are independently bound",
    altitude: "0.012 + intensity × 0.006; cluster baseline 0.020 plus intensity term",
    interactionPriority: 100,
    toggleKey: null,
    semantics: "Canonical filtered/playback-scoped incident representatives or deterministic H3 exact-count aggregations.",
    constraints: ["one shared points layer", "cluster counts are exact and never samples"],
  },
  {
    id: "transportContacts",
    label: "Transport contacts and projected tracks",
    zOrder: 65,
    primitive: "particles",
    globeGroup: "particlesLayer",
    blending: "normal-alpha",
    opacity: "freshness/evidence currency alpha only",
    altitude: "aircraft 0.016–0.018; vessels 0.007 globe-radius units",
    interactionPriority: 70,
    toggleKey: null,
    semantics: "Military/civil aviation and maritime last-known or current contact positions with explicit staleness semantics.",
    constraints: ["batched into one particle buffer per visual class", "stale positions are never represented as certainly current"],
  },
  {
    id: "orbitalAssets",
    label: "Orbital assets and launches",
    zOrder: 70,
    primitive: "particles",
    globeGroup: "particlesLayer",
    blending: "normal-alpha",
    opacity: "TLE/schedule freshness alpha only",
    altitude: "launch 0.015; propagated orbital objects 0.035–0.22 globe-radius units",
    interactionPriority: 60,
    toggleKey: "orbitalAssets",
    semantics: "TLE-derived ephemeris context and launch schedule references, never measured real-time positions.",
    constraints: ["propagation cadence is adaptive", "does not verify terrestrial incidents"],
  },
  {
    id: "attentionRings",
    label: "Incident attention rings",
    zOrder: 75,
    primitive: "rings",
    globeGroup: "ringsLayer",
    blending: "normal-alpha",
    opacity: "radial fade over time; never an uncertainty or damage footprint",
    altitude: "0.006 globe-radius units",
    interactionPriority: 5,
    toggleKey: "beacons",
    semantics: "Attention/salience animation for high-priority incidents only.",
    constraints: ["reduced motion/effects make rings static or remove repetition"],
  },
  {
    id: "theaterLabels",
    label: "Theater labels",
    zOrder: 80,
    primitive: "labels",
    globeGroup: "labelsLayer",
    blending: "normal-alpha",
    opacity: "label color selected/non-selected only",
    altitude: "0.022 globe-radius units",
    interactionPriority: 80,
    toggleKey: "theaterLabels",
    semantics: "Analyst theater navigation labels derived from filtered scope.",
    constraints: ["density-capped with exact omission accounting"],
  },
  {
    id: "htmlIncidentBadges",
    label: "HTML exact counts and alert badges",
    zOrder: 90,
    primitive: "html",
    globeGroup: "htmlElementsLayer",
    blending: "normal-alpha",
    opacity: "DOM styling; badge count is exact incident count only",
    altitude: "cluster 0.038; alert 0.026 globe-radius units",
    interactionPriority: 110,
    toggleKey: "beacons",
    semantics: "Accessible count labels and high-priority alert affordances above WebGL meshes.",
    constraints: ["cluster badge numbers are exact aggregated counts", "DOM interaction does not alter source scope"],
  },
] as const;

export function layerRegistryEntry(id: GodEyeRegistryLayerId): GodEyeLayerRegistryEntry {
  const entry = GOD_EYE_LAYER_REGISTRY.find((item) => item.id === id);
  if (!entry) throw new Error(`Unknown Godseye layer registry id: ${id}`);
  return entry;
}

/** Return registry entries ascending in paint order. Shared paths/points/particles composition must follow this order. */
export function orderedGodEyeLayers(): GodEyeLayerRegistryEntry[] {
  return [...GOD_EYE_LAYER_REGISTRY].sort((a, b) => a.zOrder - b.zOrder || a.id.localeCompare(b.id));
}

export interface LayerRegistryValidationIssue {
  code: "duplicate-id" | "duplicate-z" | "unknown-globe-group" | "invalid-order" | "missing-constraint";
  message: string;
}

/** Deterministic structural validation used by the no-network harness. */
export function validateGodEyeLayerRegistry(entries: readonly GodEyeLayerRegistryEntry[] = GOD_EYE_LAYER_REGISTRY): LayerRegistryValidationIssue[] {
  const issues: LayerRegistryValidationIssue[] = [];
  const ids = new Set<string>();
  const zOrders = new Set<number>();
  const groups = new Set<string>(GLOBE_GL_FIXED_GROUP_ORDER);
  for (const entry of entries) {
    if (ids.has(entry.id)) issues.push({ code: "duplicate-id", message: `duplicate id ${entry.id}` });
    ids.add(entry.id);
    if (zOrders.has(entry.zOrder)) issues.push({ code: "duplicate-z", message: `duplicate zOrder ${entry.zOrder}` });
    zOrders.add(entry.zOrder);
    if (!groups.has(entry.globeGroup)) issues.push({ code: "unknown-globe-group", message: `${entry.id} uses unknown globe group ${entry.globeGroup}` });
    if (!Number.isFinite(entry.zOrder) || entry.zOrder < 0 || entry.interactionPriority < 0) {
      issues.push({ code: "invalid-order", message: `${entry.id} has invalid ordering values` });
    }
    if (entry.constraints.length === 0 || entry.semantics.length < 20) {
      issues.push({ code: "missing-constraint", message: `${entry.id} lacks semantic constraints` });
    }
  }
  const sorted = orderedGodEyeLayers().map((entry) => entry.zOrder);
  if (!sorted.every((value, index) => index === 0 || value > sorted[index - 1])) {
    issues.push({ code: "invalid-order", message: "registry zOrder values are not strictly ascending" });
  }
  return issues;
}
