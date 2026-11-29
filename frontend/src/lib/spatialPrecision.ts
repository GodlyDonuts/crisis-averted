import type { ConflictEvent, GdeltGeoNewsMention, IodaInternetOutage, OsintNaturalEvent, ReliefWebRecord } from "@/types/conflict";

/**
 * Precision-honest cartography primitives (catalog batch 22).
 *
 * The module is pure and deterministic so classification, uncertainty geometry, and legend
 * bindings can be validated without WebGL. The central rule is that a stored coordinate is
 * preserved exactly, but its meaning is never upgraded: administrative centroids, gazetteer
 * references, outage reference points, and broad incident fixes remain reference coordinates,
 * not exact origins or footprints.
 */

export const EARTH_MEAN_RADIUS_KM = 6371.0088;
export const UCDP_WITHIN_KNOWN_POINT_RADIUS_KM = 25;

export type IncidentSpatialPrecisionClass =
  | "point"
  | "local-25km"
  | "locality-centroid"
  | "district"
  | "province"
  | "linear-fuzzy"
  | "country"
  | "offshore-airspace"
  | "coarse"
  | "unknown";

export type IncidentSpatialGeometryTreatment =
  | "solid-point"
  | "solid-uncertainty-ring"
  | "dashed-symbolic-ring"
  | "dotted-fuzzy-ring"
  | "reference-reticle"
  | "small-reference-point";

export interface IncidentSpatialAssessment {
  precisionClass: IncidentSpatialPrecisionClass;
  /** Larger rank means coarser/less certain spatial evidence. */
  scaleRank: number;
  label: string;
  legendLabel: string;
  coordinateMeaning: string;
  sourceAuthority: "ucdp-where-prec" | "acled-geo-precision" | "publisher-precision" | "unavailable";
  sourceField: string | null;
  sourceValue: number | null;
  sourceValueMeaning: string;
  /** Source-supported numeric uncertainty radius. Null means no measured radius was supplied. */
  uncertaintyRadiusKm: number | null;
  /** Cartographic scale cue only. It is never a claim about the real administrative/footprint size. */
  displayRadiusKm: number | null;
  geometryTreatment: IncidentSpatialGeometryTreatment;
  centralRadiusScale: number;
  requiresUncertaintyGeometry: boolean;
  legendKey: string;
  caveat: string;
}

const INCIDENT_CLASS_META: Record<IncidentSpatialPrecisionClass, Omit<IncidentSpatialAssessment, "precisionClass" | "sourceAuthority" | "sourceField" | "sourceValue" | "sourceValueMeaning">> = {
  point: {
    scaleRank: 0,
    label: "Point-precision incident fix",
    legendLabel: "solid core = point-precision fix",
    coordinateMeaning: "Publisher states the coordinate is the incident location.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: null,
    geometryTreatment: "solid-point",
    centralRadiusScale: 1,
    requiresUncertaintyGeometry: false,
    legendKey: "point",
    caveat: "Point precision is a publisher location claim, not independent verification.",
  },
  "local-25km": {
    scaleRank: 1,
    label: "Within 25 km of a known point",
    legendLabel: "solid ring = source-stated 25 km uncertainty radius",
    coordinateMeaning: "Coordinate marks a known point; the incident is source-coded as occurring within 25 km of it.",
    uncertaintyRadiusKm: UCDP_WITHIN_KNOWN_POINT_RADIUS_KM,
    displayRadiusKm: UCDP_WITHIN_KNOWN_POINT_RADIUS_KM,
    geometryTreatment: "solid-uncertainty-ring",
    centralRadiusScale: 0.72,
    requiresUncertaintyGeometry: true,
    legendKey: "local25",
    caveat: "The 25 km ring is a UCDP uncertainty class, not a damage footprint or exact boundary.",
  },
  "locality-centroid": {
    scaleRank: 1,
    label: "Named-locality centroid",
    legendLabel: "small core + dotted locality ring = centroid of a named place",
    coordinateMeaning: "Coordinate is the centroid/reference point of a named populated place, landmark, or city subsection; it is not a street-level incident origin.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 18,
    geometryTreatment: "dotted-fuzzy-ring",
    centralRadiusScale: 0.72,
    requiresUncertaintyGeometry: true,
    legendKey: "locality",
    caveat: "The dotted ring is a fixed 18 km scale cue; no source-supplied locality radius exists.",
  },
  district: {
    scaleRank: 2,
    label: "District/second-order administrative representation",
    legendLabel: "dashed ring = district-scale symbolic uncertainty cue",
    coordinateMeaning: "Coordinate represents a district/second-order administrative or intermediate source-coded location, not an exact incident origin.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 42,
    geometryTreatment: "dashed-symbolic-ring",
    centralRadiusScale: 0.58,
    requiresUncertaintyGeometry: true,
    legendKey: "district",
    caveat: "The dashed ring is a fixed 42 km scale-class cue, not the boundary or size of the administrative area.",
  },
  province: {
    scaleRank: 3,
    label: "Province/first-order administrative representation",
    legendLabel: "widely dashed ring = province-scale symbolic uncertainty cue",
    coordinateMeaning: "Coordinate represents a province/first-order administrative or similarly coarse source-coded location, not an exact incident origin.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 90,
    geometryTreatment: "dashed-symbolic-ring",
    centralRadiusScale: 0.46,
    requiresUncertaintyGeometry: true,
    legendKey: "province",
    caveat: "The dashed ring is a fixed 90 km scale-class cue, not the boundary or size of the administrative area.",
  },
  "linear-fuzzy": {
    scaleRank: 3,
    label: "Linear feature or fuzzy-area representation",
    legendLabel: "dotted ring = linear/fuzzy location, orientation unknown",
    coordinateMeaning: "Coordinate represents a linear feature or fuzzy area. Neither the feature orientation nor a radial footprint is supplied.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 65,
    geometryTreatment: "dotted-fuzzy-ring",
    centralRadiusScale: 0.5,
    requiresUncertaintyGeometry: true,
    legendKey: "linear",
    caveat: "The dotted ring is an orientation-neutral 65 km cue only; it does not depict the linear feature geometry.",
  },
  country: {
    scaleRank: 4,
    label: "Country-only representation",
    legendLabel: "open reticle = country-only/reference coordinate, never an incident origin",
    coordinateMeaning: "Coordinate is a country-level reference/representation. It must not be read as the incident origin or footprint.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 130,
    geometryTreatment: "reference-reticle",
    centralRadiusScale: 0.34,
    requiresUncertaintyGeometry: true,
    legendKey: "country",
    caveat: "The open reticle is a non-footprint reference treatment; no national boundary or radius is implied.",
  },
  "offshore-airspace": {
    scaleRank: 4,
    label: "International waters or airspace representation",
    legendLabel: "open reticle = offshore/airspace reference coordinate",
    coordinateMeaning: "Coordinate represents international waters or airspace at coarse reference precision, not an exact incident origin.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 130,
    geometryTreatment: "reference-reticle",
    centralRadiusScale: 0.34,
    requiresUncertaintyGeometry: true,
    legendKey: "offshore",
    caveat: "The open reticle is a non-footprint reference treatment; no operating area is implied.",
  },
  coarse: {
    scaleRank: 4,
    label: "Coarse publisher location",
    legendLabel: "open reticle = coarse publisher reference coordinate",
    coordinateMeaning: "Publisher precision is coarse or administratively symbolic, but no more specific machine-readable meaning is available.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 110,
    geometryTreatment: "reference-reticle",
    centralRadiusScale: 0.38,
    requiresUncertaintyGeometry: true,
    legendKey: "coarse",
    caveat: "The open reticle is a non-footprint reference treatment; no uncertainty radius is inferred.",
  },
  unknown: {
    scaleRank: 5,
    label: "Unknown spatial precision",
    legendLabel: "small core + dashed unknown-precision ring = precision not supplied",
    coordinateMeaning: "A coordinate is stored, but the publisher supplied no usable precision/accuracy semantics for it.",
    uncertaintyRadiusKm: null,
    displayRadiusKm: 55,
    geometryTreatment: "dashed-symbolic-ring",
    centralRadiusScale: 0.52,
    requiresUncertaintyGeometry: true,
    legendKey: "unknown",
    caveat: "The dashed ring is a fixed 55 km caution cue only; uncertainty may be smaller or much larger.",
  },
};

function incidentAssessment(
  precisionClass: IncidentSpatialPrecisionClass,
  sourceAuthority: IncidentSpatialAssessment["sourceAuthority"],
  sourceField: string | null,
  sourceValue: number | null,
  sourceValueMeaning: string,
): IncidentSpatialAssessment {
  return {
    precisionClass,
    ...INCIDENT_CLASS_META[precisionClass],
    sourceAuthority,
    sourceField,
    sourceValue,
    sourceValueMeaning,
  };
}

function classifyUcdpWherePrecision(wherePrec: number | null | undefined): IncidentSpatialAssessment {
  const value = typeof wherePrec === "number" && Number.isInteger(wherePrec) ? wherePrec : null;
  const sourceValueMeaning = value === null
    ? "UCDP where_prec not supplied"
    : {
      1: "UCDP where_prec 1: exact location known",
      2: "UCDP where_prec 2: within 25 km of a known point",
      3: "UCDP where_prec 3: second-order administrative division representation",
      4: "UCDP where_prec 4: first-order administrative division representation",
      5: "UCDP where_prec 5: linear feature or fuzzy-area representation",
      6: "UCDP where_prec 6: country-only representation",
      7: "UCDP where_prec 7: international waters or airspace",
    }[value] ?? `UCDP where_prec ${value}: outside the documented 1-7 contract`;
  const cls: IncidentSpatialPrecisionClass = value === 1
    ? "point"
    : value === 2
      ? "local-25km"
      : value === 3
        ? "district"
        : value === 4
          ? "province"
          : value === 5
            ? "linear-fuzzy"
            : value === 6
              ? "country"
              : value === 7
                ? "offshore-airspace"
                : "unknown";
  return incidentAssessment(cls, "ucdp-where-prec", "where_prec", value, sourceValueMeaning);
}

function classifyAcledGeoPrecision(geoPrecision: number | null | undefined): IncidentSpatialAssessment {
  const value = typeof geoPrecision === "number" && Number.isInteger(geoPrecision) ? geoPrecision : null;
  const sourceValueMeaning = value === null
    ? "ACLED geo_precision not supplied"
    : value === 1
      ? "ACLED geo_precision 1: named locality/landmark centroid or city subsection; not a street-level incident origin"
      : value === 2
        ? "ACLED geo_precision 2: intermediate spatial precision, coarser than a named locality fix"
        : value === 3
          ? "ACLED geo_precision 3: province-level or aggregated representation"
          : `ACLED geo_precision ${value}: outside the documented 1-3 contract`;
  const cls: IncidentSpatialPrecisionClass = value === 1 ? "locality-centroid" : value === 2 ? "district" : value === 3 ? "province" : "unknown";
  return incidentAssessment(cls, "acled-geo-precision", "geo_precision", value, sourceValueMeaning);
}

/**
 * Canonical incident spatial classification. ACLED metadata is authoritative for ACLED rows,
 * UCDP metadata for UCDP rows. Legacy numeric precision is deliberately conservative: because
 * the old feed did not namespace its codebook, only clearly coarse high codes are treated as
 * coarse; low numbers are not upgraded into exact-point claims.
 */
export function classifyIncidentSpatialPrecision(event: Pick<ConflictEvent, "precision" | "sourceFamily" | "ucdp" | "acled">): IncidentSpatialAssessment {
  if (event.ucdp) return classifyUcdpWherePrecision(event.ucdp.where_prec);
  if (event.acled) return classifyAcledGeoPrecision(event.acled.geo_precision);
  if (event.sourceFamily === "ucdp") return classifyUcdpWherePrecision(event.precision);
  if (event.sourceFamily === "acled") return classifyAcledGeoPrecision(event.precision);
  const value = typeof event.precision === "number" && Number.isFinite(event.precision) ? event.precision : null;
  if (value !== null && value >= 5) {
    return incidentAssessment(
      "coarse",
      "publisher-precision",
      "precision",
      value,
      `legacy publisher precision code ${value}; high code treated only as coarse because the un-namespaced codebook cannot support a stronger claim`,
    );
  }
  return incidentAssessment(
    "unknown",
    value === null ? "unavailable" : "publisher-precision",
    value === null ? null : "precision",
    value,
    value === null
      ? "no machine-readable spatial precision supplied"
      : `legacy publisher precision code ${value}; semantics unavailable, so no exact-point claim is made`,
  );
}

/* ------------------------------------------------------------------------- */
/* Deterministic uncertainty/reference geometry                               */
/* ------------------------------------------------------------------------- */

export type UncertaintyGeometryKind = "measured-ring" | "symbolic-ring" | "fuzzy-ring" | "reference-reticle";

export interface UncertaintyGeometryPath {
  points: [number, number, number][];
  kind: UncertaintyGeometryKind;
  radiusKm: number | null;
  radiusMeaning: string;
  dashed: boolean;
  /** Human-language binding that must travel with inspection/legend. */
  meaning: string;
}

function destinationPoint(lat: number, lng: number, bearingRadians: number, distanceKm: number): [number, number] {
  const angular = distanceKm / EARTH_MEAN_RADIUS_KM;
  const lat1 = lat * Math.PI / 180;
  const lng1 = lng * Math.PI / 180;
  const sinLat = Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearingRadians);
  const outLat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
  const outLng = lng1 + Math.atan2(
    Math.sin(bearingRadians) * Math.sin(angular) * Math.cos(lat1),
    Math.cos(angular) - Math.sin(lat1) * Math.sin(outLat),
  );
  return [outLat * 180 / Math.PI, ((outLng * 180 / Math.PI + 540) % 360) - 180];
}

export function geodesicCirclePoints(lat: number, lng: number, radiusKm: number, altitude: number, segments = 64, startFraction = 0, endFraction = 1): [number, number, number][] {
  const count = Math.max(4, Math.floor(segments));
  const points: [number, number, number][] = [];
  for (let index = 0; index <= count; index += 1) {
    const fraction = startFraction + (endFraction - startFraction) * (index / count);
    const bearing = fraction * Math.PI * 2;
    const [pointLat, pointLng] = destinationPoint(lat, lng, bearing, radiusKm);
    points.push([pointLat, pointLng, altitude]);
  }
  return points;
}

function dashedCirclePaths(
  lat: number,
  lng: number,
  radiusKm: number,
  altitude: number,
  kind: UncertaintyGeometryKind,
  radiusMeaning: string,
  dashCount: number,
  dutyCycle: number,
): UncertaintyGeometryPath[] {
  const paths: UncertaintyGeometryPath[] = [];
  const count = Math.max(3, Math.floor(dashCount));
  for (let dash = 0; dash < count; dash += 1) {
    const start = dash / count;
    const end = start + dutyCycle / count;
    paths.push({
      points: geodesicCirclePoints(lat, lng, radiusKm, altitude, 8, start, end),
      kind,
      radiusKm,
      radiusMeaning,
      dashed: true,
      meaning: radiusMeaning,
    });
  }
  return paths;
}

function referenceReticlePaths(lat: number, lng: number, displayRadiusKm: number, altitude: number, meaning: string): UncertaintyGeometryPath[] {
  const inner = displayRadiusKm * 0.28;
  const outer = displayRadiusKm * 0.52;
  const bracketInner = displayRadiusKm * 0.72;
  const bracketOuter = displayRadiusKm * 0.92;
  const lines: [number, number, number][][] = [];
  // Four center ticks. They mark the stored reference coordinate without filling it as an origin.
  for (const bearing of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    const [aLat, aLng] = destinationPoint(lat, lng, bearing, inner);
    const [bLat, bLng] = destinationPoint(lat, lng, bearing, outer);
    lines.push([[aLat, aLng, altitude], [bLat, bLng, altitude]]);
  }
  // Four outward corner brackets. They read as a reference reticle rather than a footprint ring.
  for (const bearing of [Math.PI / 4, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
    const [aLat, aLng] = destinationPoint(lat, lng, bearing, bracketInner);
    const [bLat, bLng] = destinationPoint(lat, lng, bearing, bracketOuter);
    const [sideLat, sideLng] = destinationPoint(lat, lng, bearing + Math.PI / 2, bracketInner);
    lines.push([[aLat, aLng, altitude], [bLat, bLng, altitude]]);
    lines.push([[aLat, aLng, altitude], [sideLat, sideLng, altitude]]);
  }
  return lines.map((points) => ({
    points,
    kind: "reference-reticle" as const,
    radiusKm: null,
    radiusMeaning: "reference reticle has no geographic radius meaning",
    dashed: false,
    meaning,
  }));
}

/** Build deterministic geometry for one incident assessment. Empty means exact/point treatment. */
export function buildIncidentUncertaintyGeometry(lat: number, lng: number, assessment: IncidentSpatialAssessment, altitude = 0.009): UncertaintyGeometryPath[] {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !assessment.requiresUncertaintyGeometry || assessment.displayRadiusKm === null) return [];
  const label = `${assessment.label}: ${assessment.caveat}`;
  if (assessment.geometryTreatment === "solid-uncertainty-ring" && assessment.uncertaintyRadiusKm !== null) {
    return [{
      points: geodesicCirclePoints(lat, lng, assessment.uncertaintyRadiusKm, altitude, 64),
      kind: "measured-ring",
      radiusKm: assessment.uncertaintyRadiusKm,
      radiusMeaning: `source-stated ${assessment.uncertaintyRadiusKm} km uncertainty radius`,
      dashed: false,
      meaning: label,
    }];
  }
  if (assessment.geometryTreatment === "reference-reticle") {
    return referenceReticlePaths(lat, lng, assessment.displayRadiusKm, altitude, label);
  }
  if (assessment.geometryTreatment === "dotted-fuzzy-ring") {
    return dashedCirclePaths(lat, lng, assessment.displayRadiusKm, altitude, "fuzzy-ring", `fixed ${assessment.displayRadiusKm} km orientation-neutral cue; no measured radius or footprint`, 18, 0.34);
  }
  return dashedCirclePaths(lat, lng, assessment.displayRadiusKm, altitude, "symbolic-ring", `fixed ${assessment.displayRadiusKm} km scale-class cue; not a footprint or administrative boundary`, assessment.precisionClass === "province" ? 10 : 12, assessment.precisionClass === "unknown" ? 0.38 : 0.48);
}

/* ------------------------------------------------------------------------- */
/* Non-incident spatial semantics                                             */
/* ------------------------------------------------------------------------- */

export type NonIncidentLayerKey = "gpsInterference" | "internetOutages" | "gdeltGeoNews" | "reliefwebHumanitarian" | "naturalEvents";

export interface NonIncidentSpatialSemantics {
  layer: NonIncidentLayerKey;
  entityLabel: string;
  spatialMeaning: string;
  geometryBinding: string;
  colorBinding: string;
  sizeBinding: string;
  opacityBinding: string;
  nonIncidentLanguage: string;
}

export const NON_INCIDENT_SPATIAL_SEMANTICS: Record<NonIncidentLayerKey, NonIncidentSpatialSemantics> = {
  gpsInterference: {
    layer: "gpsInterference",
    entityLabel: "GNSS interference H3 measurement cell",
    spatialMeaning: "Native H3 cell boundary; aviation-derived aggregate measurement area, not a point incident or minute-level interference proof.",
    geometryBinding: "hexagonal outline is the exact publisher grid cell geometry",
    colorBinding: "affected-aircraft share only: yellow 0-4%, orange >4-10%, red >10-100%",
    sizeBinding: "no size channel; cell size is fixed by the publisher H3 grid",
    opacityBinding: "freshness/evidence currency only: full alpha fresh, dimmed aging, muted stale/preserved; never severity",
    nonIncidentLanguage: "measurement cell, never an incident origin",
  },
  internetOutages: {
    layer: "internetOutages",
    entityLabel: "IODA connectivity reference point",
    spatialMeaning: "Natural Earth country/region reference placement for entity-scope connectivity evidence; not an outage origin, asset location, or footprint.",
    geometryBinding: "open diamond reticle signals symbolic entity reference; center mark is the exact reference coordinate only",
    colorBinding: "cyan family encodes connectivity evidence; lighter cyan country scope, darker teal region scope",
    sizeBinding: "marker radius encodes entity scope only: country 0.066, region 0.047 globe units",
    opacityBinding: "freshness/evidence currency only; never outage severity",
    nonIncidentLanguage: "connectivity evidence reference, never an incident origin",
  },
  gdeltGeoNews: {
    layer: "gdeltGeoNews",
    entityLabel: "GDELT media-attention mention",
    spatialMeaning: "Gazetteer coordinate for a place mentioned in news text near automated conflict-theme tags; not a verified incident location.",
    geometryBinding: "small dotted slate reference ring for city/landmark mentions; larger dashed slate reference ring for state/admin-1 centroids",
    colorBinding: "slate family encodes media attention; lighter slate city/landmark gazetteer, darker slate state/admin-1 centroid",
    sizeBinding: "radius encodes article count only: 0.032 + ln(1+articleCount)*0.014, capped at 0.074 globe units",
    opacityBinding: "freshness/evidence currency only; never tone or severity",
    nonIncidentLanguage: "media mention, never a verified incident",
  },
  reliefwebHumanitarian: {
    layer: "reliefwebHumanitarian",
    entityLabel: "ReliefWeb humanitarian metadata centroid",
    spatialMeaning: "ReliefWeb primary-country centroid joining metadata records; not a report location, disaster footprint, or incident point.",
    geometryBinding: "open country-centroid reference ring/reticle; center mark is the centroid coordinate only",
    colorBinding: "teal/orange/gold/blue/violet encode record kind only (disaster, situation report, appeal, map/infographic, other report)",
    sizeBinding: "radius encodes grouped metadata record count only: 0.038 + ln(1+recordCount)*0.016, capped at 0.082 globe units",
    opacityBinding: "freshness/evidence currency only; never humanitarian severity",
    nonIncidentLanguage: "humanitarian metadata centroid, never a verified incident",
  },
  naturalEvents: {
    layer: "naturalEvents",
    entityLabel: "Environmental event reference",
    spatialMeaning: "Source-dependent natural-event coordinate: instrumented epicenter, satellite pixel centroid, event reference, or area-polygon reference. Never conflict evidence by itself.",
    geometryBinding: "green dotted reference ring for instrumented point estimates; amber dashed caution ring for pixel, event, area, or unknown-precision references",
    colorBinding: "environmental category/kind only; palette is independent of conflict severity colors",
    sizeBinding: "fixed 0.062 globe units; magnitude is reported in inspection but never encoded in size",
    opacityBinding: "event-time freshness only; never magnitude or spatial precision",
    nonIncidentLanguage: "environmental event reference, never a conflict incident",
  },
};

export type NaturalEventSpatialClass = "instrumented-point" | "satellite-pixel-centroid" | "event-reference-point" | "area-polygon-reference" | "unknown-reference";

export interface NaturalEventSpatialAssessment {
  precisionClass: NaturalEventSpatialClass;
  label: string;
  coordinateMeaning: string;
  sourceField: string;
  sourceValue: string | null;
  requiresCautionGeometry: boolean;
}

export function classifyNaturalEventSpatialPrecision(event: Pick<OsintNaturalEvent, "id" | "coordinatePrecision" | "coordinateNote" | "geometryType">): NaturalEventSpatialAssessment {
  const supplied = event.coordinatePrecision ?? null;
  const cls: NaturalEventSpatialClass = supplied
    ?? (event.id.startsWith("usgs-") ? "instrumented-point"
      : event.id.startsWith("firms-") ? "satellite-pixel-centroid"
        : event.id.toLowerCase().startsWith("noaa-") ? "area-polygon-reference"
          : event.id.startsWith("gdacs-") || event.id.startsWith("EONET_") ? "event-reference-point"
            : "unknown-reference");
  const meta: Record<NaturalEventSpatialClass, Omit<NaturalEventSpatialAssessment, "precisionClass" | "sourceField" | "sourceValue">> = {
    "instrumented-point": {
      label: "Instrumented point estimate",
      coordinateMeaning: "Instrumentally estimated point location supplied by the environmental source (for example an earthquake epicenter); still a source estimate, not a conflict incident.",
      requiresCautionGeometry: false,
    },
    "satellite-pixel-centroid": {
      label: "Satellite pixel centroid",
      coordinateMeaning: "Coordinate is the center/reference of a satellite detection pixel, not necessarily the ignition point or fire perimeter.",
      requiresCautionGeometry: true,
    },
    "event-reference-point": {
      label: "Event reference point",
      coordinateMeaning: "Coordinate is a source event reference/representative point, not a measured footprint boundary.",
      requiresCautionGeometry: true,
    },
    "area-polygon-reference": {
      label: "Area/polygon reference coordinate",
      coordinateMeaning: "Coordinate is derived from or attached to an alert polygon/area. It is a broad reference coordinate, never a precise event origin.",
      requiresCautionGeometry: true,
    },
    "unknown-reference": {
      label: "Unknown environmental coordinate precision",
      coordinateMeaning: "The source coordinate is retained, but no usable machine-readable spatial precision semantics are available.",
      requiresCautionGeometry: true,
    },
  };
  return {
    precisionClass: cls,
    ...meta[cls],
    sourceField: "coordinatePrecision",
    sourceValue: supplied,
  };
}

export function iodaSpatialAssessment(outage: Pick<IodaInternetOutage, "coordinatePrecision" | "coordinateNote" | "entityType">) {
  return {
    precisionClass: outage.coordinatePrecision,
    label: outage.entityType === "country" ? "Country-scope reference point" : "Region-scope reference point",
    coordinateMeaning: outage.coordinateNote,
    sourceField: "coordinatePrecision",
    sourceValue: outage.coordinatePrecision,
  };
}

export function gdeltSpatialAssessment(mention: Pick<GdeltGeoNewsMention, "coordinatePrecision" | "locationType">) {
  return {
    precisionClass: mention.coordinatePrecision,
    label: mention.coordinatePrecision.includes("centroid") ? "Administrative gazetteer centroid" : "City/landmark gazetteer coordinate",
    coordinateMeaning: mention.coordinatePrecision.includes("centroid")
      ? "GDELT location type plots at the centroid of an entire state/admin-1 division; never an incident site."
      : "GDELT gazetteer coordinate for a place mentioned in article text; never a verified incident site.",
    sourceField: "locationType/coordinatePrecision",
    sourceValue: `${mention.locationType}/${mention.coordinatePrecision}`,
  };
}

export function reliefwebSpatialAssessment(record: ReliefWebRecord) {
  return {
    precisionClass: record.coordinatePrecision ?? record.location?.precision ?? null,
    label: "ReliefWeb primary-country centroid",
    coordinateMeaning: record.coordinateNote || record.location?.note || "ReliefWeb country-centroid placement only; not an incident/report location.",
    sourceField: "location.precision/coordinatePrecision",
    sourceValue: record.coordinatePrecision ?? record.location?.precision ?? null,
  };
}

/* ------------------------------------------------------------------------- */
/* Binding legend constants                                                   */
/* ------------------------------------------------------------------------- */

export const INCIDENT_HEATMAP_SPATIAL_WEIGHTS: Record<IncidentSpatialPrecisionClass, number> = {
  point: 1,
  "local-25km": 1,
  "locality-centroid": 0.85,
  district: 0.65,
  province: 0.4,
  "linear-fuzzy": 0.45,
  country: 0.15,
  "offshore-airspace": 0.15,
  coarse: 0.2,
  unknown: 0.3,
};

export const INCIDENT_HEATMAP_WEIGHT_BINDING = "heatmap weight = (0.22 + intensity × 1.12) × spatial weight (point/local25 1.00, locality 0.85, district 0.65, province 0.40, linear/fuzzy 0.45, country/offshore 0.15, coarse 0.20, unknown 0.30) × unresolved-window factor 0.58 or 1.00";

export const INCIDENT_RADIUS_BINDING = {
  variable: "precomputed heuristic intensity only",
  formula: "radius = 0.045 + intensity * 0.075 globe-radius units",
  intensityFormula: "MapOfWars intensity = clamp01(0.58×(severityRank/4) + 0.25×clamp01(log10(1+fatality-aware count)/2.5) + 0.17×recencyBoost); WarHeatMap intensity = clamp01(0.52×(severityRank/4) + 0.20×casualtyBoost + 0.10×displacementBoost + 0.16×recencyBoost + 0.08×verified), where casualtyBoost = clamp01(log10(1+min(killed,1000))/3), displacementBoost = clamp01(log10(1+min(displaced,100000))/5), recencyBoost = clamp01(1-hoursSinceOccurred/720); spatial precision coefficient is exactly 0",
  min: 0.045,
  max: 0.12,
  note: "spatial precision is never encoded in radius; casualty and verification inputs are not direct radius channels but are disclosed components of the precomputed intensity composite",
} as const;

export const SPATIAL_PRECISION_LEGEND_ENTRIES = (Object.keys(INCIDENT_CLASS_META) as IncidentSpatialPrecisionClass[]).map((precisionClass) => ({
  precisionClass,
  label: INCIDENT_CLASS_META[precisionClass].legendLabel,
  geometryTreatment: INCIDENT_CLASS_META[precisionClass].geometryTreatment,
  displayRadiusKm: INCIDENT_CLASS_META[precisionClass].displayRadiusKm,
  measuredRadiusKm: INCIDENT_CLASS_META[precisionClass].uncertaintyRadiusKm,
  caveat: INCIDENT_CLASS_META[precisionClass].caveat,
}));

export function incidentSpatialSummaryLine(assessment: IncidentSpatialAssessment): string {
  return `${assessment.label} — ${assessment.coordinateMeaning} ${assessment.caveat}`;
}

export function incidentSpatialExportProjection(assessment: IncidentSpatialAssessment) {
  return {
    precisionClass: assessment.precisionClass,
    scaleRank: assessment.scaleRank,
    label: assessment.label,
    coordinateMeaning: assessment.coordinateMeaning,
    sourceAuthority: assessment.sourceAuthority,
    sourceField: assessment.sourceField,
    sourceValue: assessment.sourceValue,
    sourceValueMeaning: assessment.sourceValueMeaning,
    uncertaintyRadiusKm: assessment.uncertaintyRadiusKm,
    displayRadiusKm: assessment.displayRadiusKm,
    geometryTreatment: assessment.geometryTreatment,
    caveat: assessment.caveat,
  };
}
