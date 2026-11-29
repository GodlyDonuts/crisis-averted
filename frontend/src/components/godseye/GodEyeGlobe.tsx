"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Globe, { type GlobeInstance } from "globe.gl";
import { cellToBoundary, cellToLatLng } from "h3-js";
import { loadGodseyeWasm, type GodseyeWasmCore } from "@/lib/godseyeWasm";
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Line,
  LineLoop,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  OctahedronGeometry,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
} from "three";
import { assetPath } from "@/lib/assets";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { ConflictEvent, ConflictTheater, GdeltGeoNewsMention, IodaInternetOutage, MilitaryAircraft, OsintAircraft, OsintLaunch, OsintNaturalEvent, OsintSatellite, OsintVessel, GpsInterferenceCell, ReliefWebRecord, SeverityKey } from "@/types/conflict";
import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec } from "satellite.js";
import { classifyAircraftRole, escapeHtml, formatRelativeTime, naturalEventColor, normalizeCategory, normalizeTheaterName, SEVERITY_META } from "@/lib/conflictData";
import { formatUtcExact, resolveIncidentOccurrenceWindow, type PlaybackMode } from "@/lib/incidentTime";
import { getIncidentEvidenceAssessment } from "@/lib/evidenceConfidence";
import {
  DOMAIN_FRESHNESS_POLICIES,
  assessLaunchSchedule,
  assessOutageWindow,
  assessTleFreshness,
  classifyTimestamp,
  classifyTransportRecords,
  colorWithFreshness,
  freshnessAssessmentLine,
  naturalEventFreshnessPolicy,
  parseTimestampMs,
  type FreshnessAssessment,
  type FreshnessState,
  type RetentionKind,
  type TransportRecordAssessment,
} from "@/lib/freshness";
import type { LayerFreshnessStatusMap } from "@/lib/snapshotFreshness";
import {
  INCIDENT_RADIUS_BINDING,
  NON_INCIDENT_SPATIAL_SEMANTICS,
  buildIncidentUncertaintyGeometry,
  classifyIncidentSpatialPrecision,
  classifyNaturalEventSpatialPrecision,
  geodesicCirclePoints,
  INCIDENT_HEATMAP_SPATIAL_WEIGHTS,
  incidentSpatialSummaryLine,
  type IncidentSpatialAssessment,
} from "@/lib/spatialPrecision";
import {
  FrameBudgetController,
  accountForCappedLayer,
  accountFromSelection,
  accountWithLayerIsolation,
  cachedTrackProjectionFor,
  createBatchedParticleGroups,
  detectDeviceQualityTier,
  detailLevelForAltitude,
  globeRenderQualityProfile,
  moreConstrainedTier,
  particleSizeForPointRadius,
  renderDetailLabel,
  resampleTrackPoints,
  resolveAdaptivePixelRatio,
  resolveTextureAnisotropy,
  satellitePropagationIntervalMs,
  selectAdaptiveEvents,
  selectAdaptiveEventsFromSpatialPage,
  selectViewportAdaptiveItems,
  summarizeRenderAccounts,
  tagGlobeObject,
  untagGlobeObject,
  viewportRadiusDegreesForDetail,
  type AdaptiveViewportSelection,
  type BatchedParticleEntry,
  type GodEyeRenderStatus,
  type RenderQualityTier,
  type RenderedCountAccount,
} from "@/lib/globeRendering";
import {
  INCIDENT_CLUSTER_ALGORITHM_VERSION,
  INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD,
  buildIncidentClusterModel,
  clusteredRepresentationCount,
  clusterGlyphCount,
  incidentClusterExpansionTarget,
  incidentClusterRadius,
  incidentGlyphFrameForAltitude,
  incidentHasH3AssignableCoordinates,
  representedIncidentCount,
  type IncidentCluster,
  type IncidentClusterModel,
  type IncidentClusterResolution,
  type IncidentGlyphFrame,
  type IncidentRenderGlyph,
} from "@/lib/incidentClustering";
import { countryChoroplethTooltip, type CountryChoroplethModel, type CountryIncidentSummary } from "@/lib/countryChoropleth";
import { layerRegistryEntry } from "@/lib/layerRegistry";
import {
  FrameWindowMonitor,
  createRendererInfoProjector,
  primeRendererInfoTelemetry,
  projectBrowserMemory,
  rendererInfoInputFrom,
  sampleRendererInfoTelemetry,
  type GlobePerformanceTelemetry,
} from "@/lib/globePerformance";
import {
  createGlobeRootFailure,
  createLayerErrorState,
  guardObjectMethods,
  layerErrorKey,
  mergeLayerErrorCollections,
  normalizeLayerErrorMessage,
  removeLayerError,
  summarizeLayerErrorIsolation,
  upsertLayerError,
  type GlobeRootFailure,
  type GodEyeLayerErrorState,
  type LayerErrorInput,
} from "@/lib/layerErrorIsolation";

export type GodEyeVisualMode = "cinematic" | "satellite";

export interface GodEyeLayerToggles {
  density: boolean;
  countryChoropleth: boolean;
  beacons: boolean;
  signals: boolean;
  theaterLabels: boolean;
  borders: boolean;
  clouds: boolean;
  orbitalAssets: boolean;
  aircraft: boolean;
  civilAviation: boolean;
  maritime: boolean;
  environmental: boolean;
  gpsInterference: boolean;
  internetOutages: boolean;
  gdeltGeoNews: boolean;
  reliefwebHumanitarian: boolean;
}

export interface GodEyeCameraState {
  lat: number;
  lng: number;
  altitude: number;
}

export interface GodEyeFocusTarget extends GodEyeCameraState {
  key: string;
}

export interface GodEyePlaybackFrame {
  start: number;
  endExclusive: number;
  mode: PlaybackMode;
}

interface GodEyeGlobeProps {
  events: ConflictEvent[];
  theaters: ConflictTheater[];
  militaryAircraft: MilitaryAircraft[];
  aircraft: OsintAircraft[];
  vessels: OsintVessel[];
  satellites: OsintSatellite[];
  launches: OsintLaunch[];
  naturalEvents: OsintNaturalEvent[];
  gpsInterference: GpsInterferenceCell[];
  internetOutages: IodaInternetOutage[];
  gdeltGeoNews: GdeltGeoNewsMention[];
  reliefwebRecords: ReliefWebRecord[];
  /** Exact country/admin-0 aggregation built by the parent from the same filtered/playback-scoped events array. */
  countryChoropleth: CountryChoroplethModel | null;
  selectedEvent: ConflictEvent | null;
  selectedTheater: ConflictTheater | null;
  focusTarget: GodEyeFocusTarget | null;
  /** Supplies the camera center when a globe instance is constructed (notably after a rendering-mode remount). A getter lets the parent keep camera motion out of React rendering. */
  getInitialCamera?: () => GodEyeCameraState | null;
  layers: GodEyeLayerToggles;
  visualMode: GodEyeVisualMode;
  autoRotate: boolean;
  playbackFrame?: GodEyePlaybackFrame | null;
  reducedMotion?: boolean;
  /** Operator-controlled effects reduction. Adaptive frame-budget protection remains active regardless. */
  reducedEffects?: boolean;
  nowMs?: number | null;
  layerFreshness?: LayerFreshnessStatusMap | null;
  selectedMilitaryAircraft?: MilitaryAircraft | null;
  selectedCivilAircraft?: OsintAircraft | null;
  selectedVessel?: OsintVessel | null;
  onRenderStatus?: (status: GodEyeRenderStatus) => void;
  onEventSelect: (event: ConflictEvent) => void;
  /** Opens the exact member inspection list when a finest-resolution H3 cluster cannot subdivide further. */
  onIncidentClusterInspect: (cluster: IncidentCluster) => void;
  /** Opens exact underlying incident evidence for one source admin-0 feature. */
  onCountryChoroplethInspect: (summary: CountryIncidentSummary) => void;
  onAircraftSelect: (aircraft: MilitaryAircraft) => void;
  onCivilAircraftSelect: (aircraft: OsintAircraft) => void;
  onVesselSelect: (vessel: OsintVessel) => void;
  onReliefWebSelect: (record: ReliefWebRecord) => void;
  onTheaterSelect: (theater: ConflictTheater) => void;
  /** Raw globe center notifications. Consumers must throttle/persist outside React if they use this for URL state. */
  onCameraChange?: (camera: GodEyeCameraState) => void;
  /** Root WebGL/initialization failure callback. Layer-local faults are isolated instead of using this root path. */
  onRenderFailure?: (failure: GlobeRootFailure) => void;
  /** Preparation faults already isolated by the parent (currently exact country/admin-0 aggregation). */
  externalLayerErrors?: GodEyeLayerErrorState[];
}

interface CountryFeature {
  type: string;
  properties: {
    NAME?: string;
    ADMIN?: string;
    ISO_A3?: string;
    [key: string]: unknown;
  };
  geometry: unknown;
}

interface InternetOutageMarker {
  key: string;
  entityType: IodaInternetOutage["entityType"];
  entityCode: string;
  entityName: string;
  countryCode: string | null;
  countryName: string | null;
  lat: number;
  lng: number;
  coordinatePrecision: IodaInternetOutage["coordinatePrecision"];
  coordinateNote: string;
  events: IodaInternetOutage[];
  datasourceMethods: string[];
}

interface GdeltNewsLocationMarker {
  key: string;
  lat: number;
  lng: number;
  locationName: string;
  coordinatePrecision: GdeltGeoNewsMention["coordinatePrecision"];
  locationType: number;
  mentions: GdeltGeoNewsMention[];
  articles: GdeltGeoNewsMention[];
  themes: string[];
  latestSlotTime: string;
}

interface ReliefWebLocationMarker {
  key: string;
  lat: number;
  lng: number;
  countryIso3: string;
  countryName: string;
  records: ReliefWebRecord[];
  latestTimestamp: string;
  dominantKind: ReliefWebRecord["recordKind"];
}

type GlobePointObject =
  | (ConflictEvent & { objectKind: "event" })
  | (IncidentCluster & { objectKind: "incidentCluster" })
  | (MilitaryAircraft & { objectKind: "aircraft" })
  | (OsintAircraft & { objectKind: "civilAircraft" })
  | (OsintVessel & { objectKind: "vessel" })
  | (OsintSatellite & { objectKind: "satellite"; altitudeKm: number })
  | (OsintLaunch & { objectKind: "launch" })
  | (OsintNaturalEvent & { objectKind: "natural" })
  | (InternetOutageMarker & { objectKind: "internetOutage" })
  | (GdeltNewsLocationMarker & { objectKind: "gdeltNews" })
  | (ReliefWebLocationMarker & { objectKind: "reliefweb" });

type GlobeHtmlObject =
  | { htmlKind: "alert"; event: ConflictEvent }
  | { htmlKind: "cluster"; cluster: IncidentCluster };

interface SignalArc {
  id: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  severity: SeverityKey;
  altitude: number;
  tooltip: string;
}

interface BorderPath {
  points: [number, number, number][];
  intensity: number;
  kind?: "border" | "aircraft" | "gps" | "internetOutage" | "incidentUncertainty" | "gdeltReference" | "reliefwebReference" | "naturalReference" | "naturalCaution";
  tooltip?: string;
  trackColor?: string;
  gpsCell?: GpsInterferenceCell;
  outageMarker?: InternetOutageMarker;
  incidentEvent?: ConflictEvent;
  incidentSpatialAssessment?: IncidentSpatialAssessment;
  referenceMeaning?: string;
}

type GeoJsonPosition = [number, number];
type GeoJsonPolygonCoordinates = GeoJsonPosition[][] | GeoJsonPosition[][][];

function borderPathsFromFeature(feature: CountryFeature): Omit<BorderPath, "intensity">[] {
  const geometry = feature.geometry as { type?: string; coordinates?: GeoJsonPolygonCoordinates } | null;
  if (!geometry?.type || !geometry.coordinates) return [];

  const polygons = geometry.type === "Polygon"
    ? [geometry.coordinates as GeoJsonPosition[][]]
    : geometry.type === "MultiPolygon"
      ? geometry.coordinates as GeoJsonPosition[][][]
      : [];

  return polygons.flatMap((polygon) =>
    polygon.map((ring) => ({
      points: ring.map(([lng, lat]) => [lat, lng, 0.004] as [number, number, number]),
    }))
  );
}

const GLOBE_RADIUS_ALTITUDE = 0.012;
const ESRI_WORLD_IMAGERY_ATTRIBUTION = "Esri, Maxar, Earthstar Geographics";

function normalizeCountryKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, "");
}

const COUNTRY_SYNONYMS: Record<string, string> = {
  russia: "russianfederation",
  syria: "syrianarabrepublic",
  iran: "iranislamicrepublicof",
  venezuela: "venezuelabolivarianrepublicof",
  vietnam: "vietnam",
  laos: "laopeoplesdemocraticrepublic",
  northkorea: "koreademocraticpeoplesrepublicof",
  southkorea: "korearepublicof",
  moldova: "moldovarepublicof",
  tanzania: "tanzaniaunitedrepublicof",
  congo: "congo",
  drc: "democraticrepublicofthecongo",
  democraticrepublicofcongo: "democraticrepublicofthecongo",
  ivorycoast: "cotedivoire",
  czechia: "czechrepublic",
  egypt: "egyptarabrepublicof",
};

function solarPositionAt(date: Date): [number, number] {
  const dayOfYear = Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000);
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
  const equationOfTime = 229.18 * (
    0.000075 +
    0.001868 * Math.cos(gamma) -
    0.032077 * Math.sin(gamma) -
    0.014615 * Math.cos(2 * gamma) -
    0.040849 * Math.sin(2 * gamma)
  );
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const utcMinutes = utcHours * 60;
  const solarTime = (utcMinutes + equationOfTime + 1440) % 1440;
  const hourAngle = solarTime / 4 - 180;
  return [-hourAngle, declination * 180 / Math.PI];
}

function createDayNightMaterial(dayTexture: Texture, nightTexture: Texture, waterTexture: Texture, bumpTexture: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      dayTexture: { value: dayTexture },
      nightTexture: { value: nightTexture },
      waterTexture: { value: waterTexture },
      bumpTexture: { value: bumpTexture },
      sunPosition: { value: new Vector2() },
      globeRotation: { value: new Vector2() },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec2 vUv;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      #define PI 3.141592653589793
      uniform sampler2D dayTexture;
      uniform sampler2D nightTexture;
      uniform sampler2D waterTexture;
      uniform sampler2D bumpTexture;
      uniform vec2 sunPosition;
      uniform vec2 globeRotation;
      varying vec3 vNormal;
      varying vec2 vUv;

      float toRad(in float a) {
        return a * PI / 180.0;
      }

      vec3 polarToCartesian(in vec2 c) {
        float theta = toRad(90.0 - c.x);
        float phi = toRad(90.0 - c.y);
        return vec3(
          sin(phi) * cos(theta),
          cos(phi),
          sin(phi) * sin(theta)
        );
      }

      void main() {
        float invLon = toRad(globeRotation.x);
        float invLat = -toRad(globeRotation.y);
        mat3 rotX = mat3(
          1.0, 0.0, 0.0,
          0.0, cos(invLat), -sin(invLat),
          0.0, sin(invLat), cos(invLat)
        );
        mat3 rotY = mat3(
          cos(invLon), 0.0, sin(invLon),
          0.0, 1.0, 0.0,
          -sin(invLon), 0.0, cos(invLon)
        );
        vec3 rotatedSunDirection = rotX * rotY * polarToCartesian(sunPosition);
        float intensity = dot(normalize(vNormal), normalize(rotatedSunDirection));
        vec4 dayColor = texture2D(dayTexture, vUv);
        vec4 nightColor = texture2D(nightTexture, vUv);
        float blendFactor = smoothstep(-0.11, 0.13, intensity);

        float waterMask = texture2D(waterTexture, vUv).r;
        float elevation = texture2D(bumpTexture, vUv).r;
        vec3 dayRgb = dayColor.rgb * vec3(0.94, 0.93, 0.9) * (0.82 + elevation * 0.1);
        vec3 nightRgb = nightColor.rgb * vec3(1.16, 0.94, 0.68) * 1.5;
        vec3 color = mix(nightRgb, dayRgb, blendFactor);

        float sunlit = max(intensity, 0.0);
        float oceanGlint = pow(sunlit, 22.0) * waterMask * blendFactor;
        color += vec3(0.34, 0.52, 0.72) * oceanGlint * 0.42;

        float terminator = smoothstep(-0.22, 0.0, intensity) * (1.0 - smoothstep(0.0, 0.22, intensity));
        color += vec3(0.08, 0.12, 0.20) * terminator;
        color = pow(color, vec3(0.96));
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}


function disposeDayNightMaterial(material: ShaderMaterial | null) {
  if (!material) return;
  for (const uniform of Object.values(material.uniforms)) {
    const value = uniform.value as unknown;
    if (value && typeof value === "object" && "dispose" in value && typeof (value as { dispose?: unknown }).dispose === "function") {
      (value as { dispose: () => void }).dispose();
    }
  }
  material.dispose();
}

function formatUnixSecondsUtc(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "Z");
}

function formatIodaScore(score: number): string {
  if (score >= 100) return Math.round(score).toLocaleString();
  if (score >= 10) return score.toFixed(1);
  return score.toFixed(2);
}

function freshnessTooltipHtml(assessment: FreshnessAssessment, timeLabel: string): string {
  const exact = assessment.timestampMs !== null ? ` · ${formatUtcExact(assessment.timestampMs)}` : "";
  return `<div class="godseye-tooltip__meta godseye-tooltip__freshness godseye-tooltip__freshness--${assessment.state}">${escapeHtml(`${freshnessAssessmentLine(assessment, timeLabel)}${exact}`)}</div>`;
}

function retentionForLayer(layerFreshness: LayerFreshnessStatusMap | null, key: keyof LayerFreshnessStatusMap): RetentionKind | null {
  const availability = layerFreshness?.[key]?.availability;
  if (availability === "preserved") return "preserved";
  if (availability === "fallback") return "fallback";
  if (availability === "degraded" || availability === "missing") return "degraded";
  return null;
}

function transportPositionLanguage(assessment: FreshnessAssessment): string {
  if (assessment.state === "fresh") return "current-position report within the domain freshness envelope";
  if (assessment.state === "aging") return "aging position contact; still shown but not treated as certainly current";
  if (assessment.state === "stale") return "stale last-known position — not a current-position claim";
  if (assessment.state === "expired") return "expired position — withheld from the current-position layer";
  if (assessment.state === "future") return "source timestamp is in the future; position currency cannot be verified";
  return "position timestamp missing/invalid; currency unknown and no projection is fabricated";
}

function markerNewestTimestamp(values: unknown[]): number | null {
  let newest: number | null = null;
  for (const value of values) {
    const ms = parseTimestampMs(value);
    if (ms !== null && (newest === null || ms > newest)) newest = ms;
  }
  return newest;
}

function transportRenderAccount<T extends object>(
  selection: AdaptiveViewportSelection<T>,
  sourceTotal: number,
  entries: readonly TransportRecordAssessment<T>[],
) {
  const base = accountFromSelection(selection);
  const byRecord = new Map(entries.map((entry) => [entry.record, entry]));
  const renderedEntries = selection.selected.map((record) => byRecord.get(record)).filter((entry): entry is TransportRecordAssessment<T> => Boolean(entry));
  return {
    ...base,
    total: sourceTotal,
    omitted: Math.max(0, sourceTotal - selection.sourceRendered),
    expiredWithheld: entries.filter((entry) => !entry.renderPosition).length,
    staleRetained: renderedEntries.filter((entry) => entry.assessment.state === "stale").length,
    unknownTime: renderedEntries.filter((entry) => ["missing", "invalid", "future", "unknown"].includes(entry.assessment.state)).length,
  };
}

function buildInternetOutageMarkers(outages: IodaInternetOutage[]): InternetOutageMarker[] {
  const groups = new Map<string, InternetOutageMarker>();
  for (const outage of outages) {
    const key = `${outage.entityType}:${outage.entityCode}`;
    let marker = groups.get(key);
    if (!marker) {
      marker = {
        key,
        entityType: outage.entityType,
        entityCode: outage.entityCode,
        entityName: outage.entityName,
        countryCode: outage.countryCode,
        countryName: outage.countryName,
        lat: outage.lat,
        lng: outage.lng,
        coordinatePrecision: outage.coordinatePrecision,
        coordinateNote: outage.coordinateNote,
        events: [],
        datasourceMethods: [],
      };
      groups.set(key, marker);
    }
    marker.events.push(outage);
    const datasourceMethod = `${outage.datasource ?? "unknown source"}/${outage.method ?? "unknown method"}`;
    if (!marker.datasourceMethods.includes(datasourceMethod)) marker.datasourceMethods.push(datasourceMethod);
  }
  return [...groups.values()];
}

function internetOutageTooltip(marker: InternetOutageMarker, nowMs = Number.NaN): string {
  const location = marker.entityType === "region" && marker.countryName
    ? `${marker.entityName}, ${marker.countryName}`
    : marker.entityName;
  const scope = marker.entityType === "country" ? "COUNTRY-SCOPE CONNECTIVITY EVIDENCE" : "REGION-SCOPE CONNECTIVITY EVIDENCE";
  const detectionLines = marker.events.slice(0, 3).map((event) => {
    const source = `${event.datasource ?? "unknown source"}/${event.method ?? "unknown method"}`;
    const horizon = event.untilEqualsQueryHorizon ? " · end equals query horizon" : "";
    const preceding = event.fromBeforeQueryWindow ? " · start precedes requested lookback" : "";
    const windowAssessment = Number.isFinite(nowMs)
      ? ` · ${assessOutageWindow({ from: event.from, until: event.until, untilEqualsQueryHorizon: event.untilEqualsQueryHorizon, nowMs }).text}`
      : "";
    return `<div class="godseye-tooltip__meta">${escapeHtml(source)} · ${formatUnixSecondsUtc(event.from)} → ${formatUnixSecondsUtc(event.until)} · IODA score ${formatIodaScore(event.score)}${horizon}${preceding}${escapeHtml(windowAssessment)}</div>`;
  }).join("");
  const additional = marker.events.length > 3
    ? `<div class="godseye-tooltip__meta">+${marker.events.length - 3} additional detection record${marker.events.length - 3 === 1 ? "" : "s"} at this entity</div>`
    : "";
  return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#75bdd1">${scope}</div><div class="godseye-tooltip__title">${escapeHtml(location)}</div><div class="godseye-tooltip__meta">${marker.events.length} IODA detection record${marker.events.length === 1 ? "" : "s"} grouped only for display · ${escapeHtml(marker.datasourceMethods.join(" · "))}</div>${detectionLines}${additional}<div class="godseye-tooltip__meta">Scores are source-specific measurements, not cross-source severity. Records are not merged into a single incident.</div><div class="godseye-tooltip__meta">coordinatePrecision ${escapeHtml(marker.coordinatePrecision)} · exact reference coordinate ${marker.lat.toFixed(6)}, ${marker.lng.toFixed(6)}</div><div class="godseye-tooltip__meta">${escapeHtml(marker.coordinateNote)}</div><div class="godseye-tooltip__meta">IODA macroscopic connectivity evidence; no cause, intent, or shutdown attribution is implied.</div></div>`;
}

const internetOutageReticleCache = new WeakMap<InternetOutageMarker, BorderPath>();

function internetOutageReticlePath(marker: InternetOutageMarker): BorderPath {
  const cached = internetOutageReticleCache.get(marker);
  if (cached) return cached;
  const radiusDegrees = marker.entityType === "country" ? 0.72 : 0.46;
  const longitudeRadius = Math.min(1.8, radiusDegrees / Math.max(0.28, Math.cos(marker.lat * Math.PI / 180)));
  const path: BorderPath = {
    points: [
      [marker.lat + radiusDegrees, marker.lng, 0.012],
      [marker.lat, marker.lng + longitudeRadius, 0.012],
      [marker.lat - radiusDegrees, marker.lng, 0.012],
      [marker.lat, marker.lng - longitudeRadius, 0.012],
      [marker.lat + radiusDegrees, marker.lng, 0.012],
    ],
    intensity: 0,
    kind: "internetOutage" as const,
    tooltip: internetOutageTooltip(marker),
    outageMarker: marker,
  };
  internetOutageReticleCache.set(marker, path);
  return path;
}

function internetOutageReticlePaths(markers: InternetOutageMarker[]): BorderPath[] {
  return markers.map(internetOutageReticlePath);
}

const GDELT_NEWS_PRECISION_RANK: Record<GdeltGeoNewsMention["coordinatePrecision"], number> = {
  "us-city-or-landmark": 2,
  "world-city-or-landmark": 2,
  "us-state-centroid": 1,
  "world-admin1-centroid": 1,
};

const GDELT_NEWS_PRECISION_LANGUAGE: Record<GdeltGeoNewsMention["coordinatePrecision"], string> = {
  "us-city-or-landmark": "US city/landmark-level gazetteer coordinate supplied by GDELT for a place mentioned in the article text — not an incident site",
  "world-city-or-landmark": "city/landmark-level gazetteer coordinate supplied by GDELT for a place mentioned in the article text — not an incident site",
  "us-state-centroid": "US-state-level mention plotted at the centroid of that entire state — coarse symbolic placement supplied by GDELT, never an incident site",
  "world-admin1-centroid": "admin-1-level mention plotted at the centroid of that entire division — coarse symbolic placement supplied by GDELT, never an incident site",
};

function buildGdeltNewsMarkers(mentions: GdeltGeoNewsMention[]): GdeltNewsLocationMarker[] {
  const groups = new Map<string, GdeltNewsLocationMarker>();
  for (const mention of mentions) {
    const key = `${mention.lat.toFixed(3)}:${mention.lng.toFixed(3)}:${mention.locationName}`;
    let marker = groups.get(key);
    if (!marker) {
      marker = {
        key,
        lat: mention.lat,
        lng: mention.lng,
        locationName: mention.locationName,
        coordinatePrecision: mention.coordinatePrecision,
        locationType: mention.locationType,
        mentions: [],
        articles: [],
        themes: [],
        latestSlotTime: mention.slotTime,
      };
      groups.set(key, marker);
    }
    marker.mentions.push(mention);
    if (!marker.articles.some((article) => article.url === mention.url)) marker.articles.push(mention);
    for (const theme of mention.themes) {
      if (!marker.themes.includes(theme)) marker.themes.push(theme);
    }
    if (mention.slotTime > marker.latestSlotTime) marker.latestSlotTime = mention.slotTime;
    if (GDELT_NEWS_PRECISION_RANK[mention.coordinatePrecision] > GDELT_NEWS_PRECISION_RANK[marker.coordinatePrecision]) {
      marker.coordinatePrecision = mention.coordinatePrecision;
      marker.locationType = mention.locationType;
    }
  }
  for (const marker of groups.values()) {
    marker.themes.sort();
    marker.articles.sort((a, b) =>
      (b.themes.length - a.themes.length) ||
      (a.proximityChars - b.proximityChars) ||
      b.slotTime.localeCompare(a.slotTime) ||
      a.url.localeCompare(b.url)
    );
  }
  return [...groups.values()];
}

function gdeltNewsTooltip(marker: GdeltNewsLocationMarker, nowMs = Number.NaN): string {
  const articleCount = marker.articles.length;
  const articleLines = marker.articles.slice(0, 3).map((mention) => {
    const headline = mention.title ? escapeHtml(mention.title) : `${escapeHtml(mention.domain)} (headline not supplied by feed)`;
    const timestamp = mention.seenAt ?? mention.slotTime;
    const timestampMs = parseTimestampMs(timestamp);
    const timing = mention.seenAt
      ? `first seen ${formatRelativeTime(Date.parse(mention.seenAt))}`
      : `captured ${formatRelativeTime(Date.parse(mention.slotTime))} · per-article publication time not supplied`;
    const exact = timestampMs !== null ? ` · ${formatUtcExact(timestampMs)}` : "";
    const tone = mention.tone !== null ? ` · automated tone ${mention.tone.toFixed(1)}` : "";
    const translated = mention.collection === "machine-translated" ? " · machine-translated" : "";
    return `<div class="godseye-tooltip__meta">• ${headline} — ${escapeHtml(mention.domain)} · ${timing}${exact}${tone}${translated}</div>`;
  }).join("");
  const additional = articleCount > 3
    ? `<div class="godseye-tooltip__meta">+${articleCount - 3} further article${articleCount - 3 === 1 ? "" : "s"} at this location</div>`
    : "";
  const themeList = marker.themes.map((theme) => theme.toLowerCase().replace(/_/g, " ")).join(", ");
  const newest = markerNewestTimestamp(marker.mentions.flatMap((mention) => [mention.seenAt, mention.slotTime]));
  const freshness = classifyTimestamp({ timestamp: newest, nowMs, policy: DOMAIN_FRESHNESS_POLICIES["media-attention"], timeLabel: "newest media observation" });
  return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#9fb0c9">CONFLICT-NEWS MEDIA MENTION · NOT A VERIFIED INCIDENT</div><div class="godseye-tooltip__title">${escapeHtml(marker.locationName)}</div><div class="godseye-tooltip__meta">${articleCount} article${articleCount === 1 ? "" : "s"} mention${articleCount === 1 ? "s" : ""} this location within a sentence or two of automated conflict-theme tags (${escapeHtml(themeList)})</div>${freshnessTooltipHtml(freshness, "newest media observation")}${articleLines}${additional}<div class="godseye-tooltip__meta">GDELT locationType ${marker.locationType} · coordinatePrecision ${escapeHtml(marker.coordinatePrecision)} · exact gazetteer coordinate ${marker.lat.toFixed(6)}, ${marker.lng.toFixed(6)}</div><div class="godseye-tooltip__meta">${escapeHtml(GDELT_NEWS_PRECISION_LANGUAGE[marker.coordinatePrecision])}</div><div class="godseye-tooltip__meta">Media-attention geography only: no event is confirmed at this point. GDELT geocoding, translation, and theme tagging are automated and error-prone. Source: GDELT GKG 2.1 feeds · The GDELT Project.</div></div>`;
}


const RELIEFWEB_KIND_LABEL: Record<ReliefWebRecord["recordKind"], string> = {
  disaster: "ReliefWeb disaster index entry",
  "situation-report": "situation report",
  appeal: "appeal / response plan",
  "map-infographic": "map / infographic",
  "other-report": "humanitarian report/analysis",
};
const RELIEFWEB_KIND_RANK: Record<ReliefWebRecord["recordKind"], number> = { disaster: 3, "situation-report": 2, appeal: 2, "map-infographic": 1, "other-report": 1 };
const RELIEFWEB_KIND_COLOR: Record<ReliefWebRecord["recordKind"], string> = { disaster: "#ff9a62", "situation-report": "#7dd8d0", appeal: "#f0c36d", "map-infographic": "#93b8e8", "other-report": "#a8a3d8" };

function buildReliefWebMarkers(records: ReliefWebRecord[]): ReliefWebLocationMarker[] {
  const groups = new Map<string, ReliefWebLocationMarker>();
  for (const record of records) {
    if (!record.location) continue;
    const key = `${record.location.countryIso3}:${record.location.lat.toFixed(3)}:${record.location.lng.toFixed(3)}`;
    let marker = groups.get(key);
    if (!marker) {
      marker = { key, lat: record.location.lat, lng: record.location.lng, countryIso3: record.location.countryIso3, countryName: record.location.countryName, records: [], latestTimestamp: record.publisherTimestamp, dominantKind: record.recordKind };
      groups.set(key, marker);
    }
    marker.records.push(record);
    if (Date.parse(record.publisherTimestamp) > Date.parse(marker.latestTimestamp)) marker.latestTimestamp = record.publisherTimestamp;
    if (RELIEFWEB_KIND_RANK[record.recordKind] > RELIEFWEB_KIND_RANK[marker.dominantKind]) marker.dominantKind = record.recordKind;
  }
  for (const marker of groups.values()) {
    marker.records.sort((a, b) => Date.parse(b.publisherTimestamp) - Date.parse(a.publisherTimestamp) || RELIEFWEB_KIND_RANK[b.recordKind] - RELIEFWEB_KIND_RANK[a.recordKind] || a.id.localeCompare(b.id));
  }
  return [...groups.values()].sort((a, b) => b.records.length - a.records.length || Date.parse(b.latestTimestamp) - Date.parse(a.latestTimestamp) || a.key.localeCompare(b.key));
}

function reliefwebTooltip(marker: ReliefWebLocationMarker, nowMs = Number.NaN): string {
  const lines = marker.records.slice(0, 3).map((record) => {
    const source = record.organizations[0]?.shortname ?? record.organizations[0]?.name ?? "original source linked";
    const status = record.status ? ` · ${escapeHtml(record.status)}` : "";
    const publisherMs = parseTimestampMs(record.publisherTimestamp);
    const exact = publisherMs !== null ? ` · ${formatUtcExact(publisherMs)}` : "";
    return `<div class="godseye-tooltip__meta">• ${escapeHtml(record.title)} — ${escapeHtml(RELIEFWEB_KIND_LABEL[record.recordKind])}${status} · ${escapeHtml(source)} · ${formatRelativeTime(Date.parse(record.publisherTimestamp))}${exact}</div>`;
  }).join("");
  const additional = marker.records.length > 3 ? `<div class="godseye-tooltip__meta">+${marker.records.length - 3} additional ReliefWeb metadata record${marker.records.length - 3 === 1 ? "" : "s"} at this national centroid</div>` : "";
  const newest = markerNewestTimestamp(marker.records.flatMap((record) => [record.publisherTimestamp, record.dates?.changed, record.dates?.created, record.dates?.original]));
  const freshness = classifyTimestamp({ timestamp: newest, nowMs, policy: DOMAIN_FRESHNESS_POLICIES["humanitarian-context"], timeLabel: "newest report metadata" });
  return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#7dd8d0">HUMANITARIAN INTELLIGENCE · NOT A VERIFIED INCIDENT</div><div class="godseye-tooltip__title">${escapeHtml(marker.countryName)}</div><div class="godseye-tooltip__meta">${marker.records.length} ReliefWeb disaster/report metadata record${marker.records.length === 1 ? "" : "s"} grouped only because they share a country centroid</div>${freshnessTooltipHtml(freshness, "newest report metadata")}${lines}${additional}<div class="godseye-tooltip__meta">location.precision country-centroid · exact centroid coordinate ${marker.lat.toFixed(6)}, ${marker.lng.toFixed(6)}</div><div class="godseye-tooltip__meta">Symbolic ReliefWeb country-centroid placement only — not a report location, incident point, disaster footprint, or verification of impact. Narrative, attachments, and images are deliberately not redistributed; open ReliefWeb for source material.</div></div>`;
}

function incidentPointRadius(event: ConflictEvent): number {
  // Radius is bound to heuristic intensity only. Severity remains color-only and spatial
  // precision remains geometry-only, so no single visual channel silently mixes variables.
  return INCIDENT_RADIUS_BINDING.min + Math.min(1, Math.max(0, event.intensity)) * (INCIDENT_RADIUS_BINDING.max - INCIDENT_RADIUS_BINDING.min);
}

const incidentSpatialAssessmentCache = new WeakMap<ConflictEvent, IncidentSpatialAssessment>();
function incidentSpatialAssessmentFor(event: ConflictEvent): IncidentSpatialAssessment {
  const cached = incidentSpatialAssessmentCache.get(event);
  if (cached) return cached;
  const assessment = classifyIncidentSpatialPrecision(event);
  incidentSpatialAssessmentCache.set(event, assessment);
  return assessment;
}

function incidentUncertaintyPath(event: ConflictEvent, geometry: ReturnType<typeof buildIncidentUncertaintyGeometry>[number]): BorderPath {
  const assessment = incidentSpatialAssessmentFor(event);
  return {
    points: geometry.points,
    intensity: 0,
    kind: "incidentUncertainty",
    incidentEvent: event,
    incidentSpatialAssessment: assessment,
    referenceMeaning: geometry.meaning,
    tooltip: `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#f0c36d">SPATIAL PRECISION / UNCERTAINTY</div><div class="godseye-tooltip__title">${escapeHtml(event.title)}</div><div class="godseye-tooltip__meta">${escapeHtml(incidentSpatialSummaryLine(assessment))}</div><div class="godseye-tooltip__meta">Stored coordinate ${event.lat.toFixed(5)}, ${event.lng.toFixed(5)} retained exactly · source field ${escapeHtml(assessment.sourceField ?? "none")}: ${escapeHtml(assessment.sourceValueMeaning)}</div></div>`,
  };
}

function referenceRingPaths(
  lat: number,
  lng: number,
  kind: NonNullable<BorderPath["kind"]>,
  referenceMeaning: string,
  tooltip: string,
  radiusKm: number,
  dashCount: number,
  dutyCycle: number,
): BorderPath[] {
  const paths: BorderPath[] = [];
  for (let dash = 0; dash < dashCount; dash += 1) {
    paths.push({
      points: geodesicCirclePoints(lat, lng, radiusKm, 0.011, 7, dash / dashCount, (dash + dutyCycle) / dashCount),
      intensity: 0,
      kind,
      referenceMeaning,
      tooltip,
    });
  }
  return paths;
}

function unresolvedWindowIntersectsPlaybackFrame(event: ConflictEvent, playbackFrame: GodEyePlaybackFrame | null | undefined): boolean {
  if (!playbackFrame) return false;
  const occurrence = resolveIncidentOccurrenceWindow(event);
  return Boolean(
    occurrence
    && occurrence.precision !== "second"
    && occurrence.start < playbackFrame.endExclusive
    && occurrence.endExclusive > playbackFrame.start
  );
}

function buildSignalArcs(events: ConflictEvent[], theaters: ConflictTheater[], selectedTheater: ConflictTheater | null, maximum = 22): { arcs: SignalArc[]; candidateCount: number } {
  const relevantTheaters = selectedTheater ? [selectedTheater] : theaters.slice(0, 3);
  const arcs: SignalArc[] = [];

  for (const theater of relevantTheaters) {
    const theaterEvents = events
      .filter((event) => event.theater === theater.slug && classifyIncidentSpatialPrecision(event).scaleRank <= 3)
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, 7);

    for (let index = 0; index < theaterEvents.length - 1; index++) {
      const start = theaterEvents[index];
      const end = theaterEvents[index + 1];
      const distance = Math.hypot(start.lat - end.lat, start.lng - end.lng);
      if (distance < 0.5 || distance > 32) continue;
      arcs.push({
        id: `${start.id}-${end.id}`,
        startLat: start.lat,
        startLng: start.lng,
        endLat: end.lat,
        endLng: end.lng,
        severity: start.severity,
        altitude: Math.min(0.24, 0.07 + distance / 240),
        tooltip: `Temporal incident-sequence signal — not movement, causality, or a verified route. Endpoints preserve source coordinates: ${escapeHtml(classifyIncidentSpatialPrecision(start).label)} at ${start.lat.toFixed(6)}, ${start.lng.toFixed(6)} → ${escapeHtml(classifyIncidentSpatialPrecision(end).label)} at ${end.lat.toFixed(6)}, ${end.lng.toFixed(6)}. Province/linear/country/offshore/unknown-precision incidents are excluded from this layer.`,
      });
    }
  }

  // candidateCount is the exact pre-cap pool: omissions are attributable entirely to the
  // adaptive cap, never to silent truncation inside the builder.
  return { arcs: arcs.slice(0, maximum), candidateCount: arcs.length };
}

function globeObjectAltitude(point: GlobePointObject): number {
  if (point.objectKind === "aircraft") return 0.018;
  if (point.objectKind === "civilAircraft") return 0.016;
  if (point.objectKind === "vessel") return 0.007;
  if (point.objectKind === "satellite") return Math.min(0.22, 0.035 + (point.altitudeKm / 22000));
  if (point.objectKind === "launch") return 0.015;
  if (point.objectKind === "internetOutage") return 0.017;
  if (point.objectKind === "gdeltNews") return 0.013;
  if (point.objectKind === "reliefweb") return 0.015;
  if (point.objectKind === "natural") return 0.014;
  if (point.objectKind === "incidentCluster") return GLOBE_RADIUS_ALTITUDE + 0.008 + (point.maxIntensity * 0.005);
  return GLOBE_RADIUS_ALTITUDE + (point.intensity * 0.006);
}

const transportTrackPathCache = new WeakMap<object, Map<string, BorderPath | null>>();
const wasmTrackPathCache = new WeakMap<object, Map<string, BorderPath>>();

/**
 * Identity-stable projected-track paths. globe.gl re-digests every retained path whenever the
 * shared paths layer is re-set, so rebuilding these wrapper objects on each camera-density
 * recompute would force full geometry interpolation for unchanged tracks. Weak-keyed on the
 * source record, the cache is exact for immutable snapshot inputs and garbage-collects with them.
 */
function transportTrackPath(
  owner: object,
  input: { lat: number; lng: number; track: number | null | undefined; speed: number | null | undefined },
  label: string,
  color: string,
  sampleCount: number,
  minSpeed: number,
  horizonHours: number,
  title: string,
  engineLabel = "short-horizon dead reckoning",
): BorderPath | null {
  const cacheKey = [
    input.lat, input.lng, input.track ?? "x", input.speed ?? "x",
    label, color, sampleCount, minSpeed, horizonHours, title, engineLabel,
  ].join("|");
  let forOwner = transportTrackPathCache.get(owner);
  if (!forOwner) {
    forOwner = new Map();
    transportTrackPathCache.set(owner, forOwner);
  }
  if (forOwner.has(cacheKey)) return forOwner.get(cacheKey) ?? null;
  const points = cachedTrackProjectionFor(owner, input, { minSpeed, horizonHours, sampleCount });
  const path = points
    ? {
      points,
      intensity: 0,
      kind: "aircraft" as const,
      trackColor: color,
      tooltip: `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:${color}">${label}</div><div class="godseye-tooltip__title">${escapeHtml(title)}</div><div class="godseye-tooltip__meta">${Math.round(input.speed ?? 0)} kt · ${Math.round(input.track ?? 0)}° · ${engineLabel}</div></div>`,
    }
    : null;
  forOwner.set(cacheKey, path);
  return path;
}

function gpsInterferenceTooltip(cell: GpsInterferenceCell, nowMs = Number.NaN): string {
  const assessment = classifyTimestamp({
    timestamp: cell.observedAt ?? null,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["gps-interference"],
    timeLabel: "daily interference-grid date",
  });
  const resolution = cell.observedAtResolution === "day" || !cell.observedAtResolution ? "day-resolution publisher date; no intra-day measurement time is supplied" : "publisher timestamp";
  return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#CC79A7">GPS/GNSS INTERFERENCE H3 CELL</div><div class="godseye-tooltip__title">${Math.round(cell.affectedShare * 100)}% affected aircraft</div><div class="godseye-tooltip__meta">H3 cell ${escapeHtml(cell.hex)} · ${cell.badAircraft} bad / ${cell.goodAircraft} good / ${cell.aircraftCount} total aircraft reports · gpsjam.org</div>${freshnessTooltipHtml(assessment, "daily interference-grid date")}<div class="godseye-tooltip__meta">${escapeHtml(resolution)}; native H3 cell boundary is aviation-derived aggregate measurement evidence, not a point incident, exact jammer location, or minute-level interference proof.</div></div>`;
}

function clusterCountText(count: number): string {
  return count.toLocaleString("en-US");
}

function incidentClusterTooltip(cluster: IncidentCluster, playbackActive: boolean): string {
  const severity = SEVERITY_META[cluster.maxSeverity];
  const severityLine = (["critical", "high", "medium", "low"] as const)
    .map((key) => `${key} ${clusterCountText(cluster.severityCounts[key])}`)
    .join(" · ");
  const categoryLine = cluster.categoryComposition.slice(0, 4)
    .map((entry) => `${normalizeCategory(entry.category)} ${clusterCountText(entry.count)}`)
    .join(" · ");
  const remainingCategories = cluster.categoryComposition.slice(4).reduce((sum, entry) => sum + entry.count, 0);
  const precisionLine = cluster.precisionComposition.slice(0, 5)
    .map((entry) => `${entry.precisionClass} ${clusterCountText(entry.count)}`)
    .join(" · ");
  const timeLine = cluster.earliestOccurredAt !== null && cluster.latestOccurredAt !== null
    ? `${formatUtcExact(cluster.earliestOccurredAt)} → ${formatUtcExact(cluster.latestOccurredAt)}`
    : "time unavailable";
  const expansion = incidentClusterExpansionTarget(cluster.resolution);
  const verificationLine = (["corroborated", "confirmed-authoritative", "single-source", "unconfirmed", "inferred", "contested", "corrected", "retracted", "unknown"] as const)
    .map((state) => [state, cluster.verificationStateCounts[state] ?? 0] as const)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${state} ${clusterCountText(count)}`)
    .join(" · ") || "verification state unavailable";
  const clickLine = expansion
    ? `click zooms predictably to H3 r${expansion.resolution} (one native hierarchy step)`
    : "click opens the exact member inspection list; H3 r5 is the finest implemented expansion";
  return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:${severity.color}">INCIDENT CLUSTER · EXACT COUNT · H3 R${cluster.resolution}</div><div class="godseye-tooltip__title">${clusterCountText(cluster.count)} aggregated incident${cluster.count === 1 ? "" : "s"}</div><div class="godseye-tooltip__meta">${playbackActive ? "Playback-frame filtered population" : "Filtered incident population"} · aggregation only, never deletion or sampling. Export scope semantics are unchanged. Critical incidents are exempt from absorption and render individually${cluster.exemptCriticalCount > 0 ? ` (${clusterCountText(cluster.exemptCriticalCount)} in this H3 cell)` : ""}.</div><div class="godseye-tooltip__meta">${escapeHtml(severityLine)}</div><div class="godseye-tooltip__meta">${escapeHtml(categoryLine)}${remainingCategories > 0 ? ` · other categories ${clusterCountText(remainingCategories)}` : ""}</div><div class="godseye-tooltip__meta">${escapeHtml(timeLine)}</div><div class="godseye-tooltip__meta">spatial precision distribution: ${escapeHtml(precisionLine)} · ${clusterCountText(cluster.spatiallyUncertainCount)} uncertainty/reference-treated · ${clusterCountText(cluster.unknownSpatialCount)} unknown · ${clusterCountText(cluster.temporalUncertaintyCount)} uncertain time</div><div class="godseye-tooltip__meta">verification states: ${escapeHtml(verificationLine)}</div><div class="godseye-tooltip__meta">publisher verified flags ${clusterCountText(cluster.verifiedCount)} · flags are provenance only, never independent confirmation · legacy correlation corroborated ${clusterCountText(cluster.corroboratedCount)} · contested ${clusterCountText(cluster.contestedCount)}</div><div class="godseye-tooltip__meta">cell ${escapeHtml(cluster.cell)}${cluster.parentCell ? ` · parent ${escapeHtml(cluster.parentCell)}` : " · root resolution"} · nominal H3 edge ${cluster.nominalEdgeKm.toFixed(1)} km</div><div class="godseye-tooltip__meta">Weighted spherical centroid of stored member coordinates ${cluster.lat.toFixed(5)}, ${cluster.lng.toFixed(5)} — an aggregation anchor, never an incident origin, footprint, or uncertainty boundary.</div><div class="godseye-tooltip__meta">${escapeHtml(clickLine)}</div></div>`;
}

function incidentRenderAccount(frame: IncidentGlyphFrame, selection: AdaptiveViewportSelection<IncidentRenderGlyph>): RenderedCountAccount {
  const selected = selection.selected;
  const clusteredRendered = clusteredRepresentationCount(selected);
  const sourceRendered = representedIncidentCount(selected);
  const glyphRendered = selected.length;
  return {
    total: frame.inputEventCount,
    rendered: sourceRendered,
    omitted: Math.max(0, frame.inputEventCount - sourceRendered - frame.unassignableEventCount),
    integrityDropped: frame.unassignableEventCount,
    viewportCandidates: frame.clusteringActive ? undefined : selection.viewportCandidates,
    outsideViewport: frame.clusteringActive ? undefined : selection.outsideViewport,
    forcedIncluded: selection.forcedIncluded,
    cap: selection.cap,
    aggregationMode: frame.clusteringActive ? "h3-hierarchical" : "raw-incidents",
    aggregationResolution: frame.resolution,
    glyphTotal: frame.glyphs.length,
    glyphRendered,
    glyphOmitted: Math.max(0, frame.glyphs.length - glyphRendered),
    viewportGlyphCandidates: selection.viewportCandidates,
    outsideViewportGlyphs: selection.outsideViewport,
    clusterGlyphTotal: frame.clusterGlyphCount,
    clusterGlyphRendered: clusterGlyphCount(selected),
    singletonGlyphTotal: frame.singletonGlyphCount,
    singletonGlyphRendered: glyphRendered - clusterGlyphCount(selected),
    clusteredEventsTotal: frame.clusteredEventCount,
    clusteredEventsRendered: clusteredRendered,
    clusteredEventsOmitted: Math.max(0, frame.clusteredEventCount - clusteredRendered),
    unassignableEvents: frame.unassignableEventCount,
    rawPointThreshold: INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD,
  };
}

interface GuardedLayerPreparation<T> {
  value: T;
  error: unknown | null;
}

/** Catch preparation faults inside one layer computation so React rendering can continue with an empty visual layer. */
function guardLayerPreparation<T>(compute: () => T, fallback: () => T): GuardedLayerPreparation<T> {
  try {
    return { value: compute(), error: null };
  } catch (error) {
    return { value: fallback(), error };
  }
}

function emptyIncidentGlyphFrame(inputEventCount: number): IncidentGlyphFrame {
  return {
    algorithmVersion: `${INCIDENT_CLUSTER_ALGORITHM_VERSION}+isolated-empty`,
    clusteringActive: false,
    resolution: null,
    inputEventCount,
    glyphs: [],
    clusters: [],
    glyphsByEventId: new Map(),
    clusterGlyphCount: 0,
    singletonGlyphCount: 0,
    clusteredEventCount: 0,
    unassignableEventCount: 0,
    exemptCriticalEventCount: 0,
    representedEventCount: 0,
    maximumClusterCount: 0,
  };
}

/** Structurally valid empty model used only after incident aggregation itself has been fault-isolated. */
function emptyIncidentClusterModel(inputEventCount: number): IncidentClusterModel {
  const rawFrame = emptyIncidentGlyphFrame(inputEventCount);
  const frames = [1, 2, 3, 4, 5].reduce((accumulator, resolution) => {
    accumulator[resolution as IncidentClusterResolution] = { ...rawFrame, resolution: resolution as IncidentClusterResolution };
    return accumulator;
  }, {} as IncidentClusterModel["frames"]);
  return {
    algorithmVersion: `${INCIDENT_CLUSTER_ALGORITHM_VERSION}+isolated-empty`,
    inputEventCount,
    rawThreshold: INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD,
    invalidCoordinateCount: 0,
    indexableEventCount: 0,
    rawFrame,
    frames,
  };
}

function buildOrbitPosition(radius: number, angle: number, inclination: number): Vector3 {
  return new Vector3(
    radius * Math.cos(angle),
    radius * Math.sin(angle) * Math.sin(inclination),
    radius * Math.sin(angle) * Math.cos(inclination)
  );
}

export default function GodEyeGlobe({
  events,
  theaters,
  militaryAircraft,
  aircraft,
  vessels,
  satellites,
  launches,
  naturalEvents,
  gpsInterference,
  internetOutages,
  gdeltGeoNews,
  reliefwebRecords,
  countryChoropleth,
  selectedEvent,
  selectedTheater,
  focusTarget,
  getInitialCamera,
  layers,
  visualMode,
  autoRotate,
  playbackFrame = null,
  reducedMotion = false,
  reducedEffects = false,
  nowMs = null,
  layerFreshness = null,
  selectedMilitaryAircraft = null,
  selectedCivilAircraft = null,
  selectedVessel = null,
  onRenderStatus,
  onEventSelect,
  onIncidentClusterInspect,
  onCountryChoroplethInspect,
  onAircraftSelect,
  onCivilAircraftSelect,
  onVesselSelect,
  onReliefWebSelect,
  onTheaterSelect,
  onCameraChange,
  onRenderFailure,
  externalLayerErrors = [],
}: GodEyeGlobeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeInstance | null>(null);
  const materialRef = useRef<ShaderMaterial | null>(null);
  const [viewFocus, setViewFocus] = useState({ lat: 20, lng: 0, altitude: 2.2 });
  const hoveredCountryKeyRef = useRef<string | null>(null);
  const [wasmCore, setWasmCore] = useState<GodseyeWasmCore | null>(null);
  const cloudsRef = useRef<Mesh | null>(null);
  const layersRef = useRef(layers);
  const getInitialCameraRef = useRef(getInitialCamera);
  const onCameraChangeRef = useRef(onCameraChange);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const earthTexturesRef = useRef<Texture[]>([]);
  const particleTexturesRef = useRef<Map<string, CanvasTexture>>(new Map());
  const frameBudgetRef = useRef<FrameBudgetController | null>(null);
  const reducedEffectsRef = useRef(reducedEffects);
  const [deviceQualityTier] = useState<RenderQualityTier>(() => {
    if (typeof window === "undefined") return "full";
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    return detectDeviceQualityTier({
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      narrowViewport: Math.min(window.innerWidth, window.innerHeight) < 760,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      saveData: connection?.saveData,
    });
  });
  const [runtimeQualityTier, setRuntimeQualityTier] = useState<RenderQualityTier>(deviceQualityTier);
  // Frame-budget window completion counter, mirrored into React state at most once per completed
  // measurement window (~1Hz at 60fps) so published frame diagnostics never go stale when no tier
  // transition or camera move happens to re-render the component.
  const [frameWindowsCompleted, setFrameWindowsCompleted] = useState(0);
  const performanceTelemetryRef = useRef<GlobePerformanceTelemetry | null>(null);
  const [performanceWindowSequence, setPerformanceWindowSequence] = useState(0);
  const [applicationLayerErrors, setApplicationLayerErrors] = useState<GodEyeLayerErrorState[]>([]);
  const qualityTier = reducedEffects ? moreConstrainedTier(runtimeQualityTier, "constrained") : runtimeQualityTier;
  const qualityTierRef = useRef<RenderQualityTier>(qualityTier);
  const freshnessNowMs = nowMs ?? Number.NaN;
  const freshnessNowRef = useRef(freshnessNowMs);

  useEffect(() => {
    getInitialCameraRef.current = getInitialCamera;
  }, [getInitialCamera]);

  useEffect(() => {
    onCameraChangeRef.current = onCameraChange;
  }, [onCameraChange]);

  useEffect(() => {
    qualityTierRef.current = qualityTier;
  }, [qualityTier]);

  useEffect(() => {
    reducedEffectsRef.current = reducedEffects;
  }, [reducedEffects]);

  useEffect(() => {
    freshnessNowRef.current = freshnessNowMs;
  }, [freshnessNowMs]);

  const clearLayerApplicationError = useCallback((key: string) => {
    setApplicationLayerErrors((current) => {
      const next = removeLayerError(current, key);
      return next.length === current.length ? current : next;
    });
  }, []);

  const recordLayerApplicationError = useCallback((
    input: Omit<LayerErrorInput, "error" | "stage" | "recovery">,
    error: unknown,
  ) => {
    const stage = input.sharedFailureDomain ? "shared-primitive-application" as const : "layer-application" as const;
    const isolated = createLayerErrorState({
      ...input,
      stage,
      error,
      deactivated: true,
    });
    setApplicationLayerErrors((current) => {
      const next = upsertLayerError(current, isolated);
      return next.length === current.length && next.every((item, index) => item === current[index]) ? current : next;
    });
  }, []);

  /**
   * Guarded imperative layer application. A synchronous application failure clears the smallest
   * truthful primitive batch, records an operator-visible error, and leaves the rest of the globe
   * tree mounted. Shared globe.gl primitives are explicitly marked as shared failure domains
   * rather than pretending per-layer WebGL/GPU isolation exists.
   */
  const guardedGlobeForLayer = useCallback((
    globe: GlobeInstance,
    input: Omit<LayerErrorInput, "error" | "stage" | "recovery">,
    dataMethod: PropertyKey,
    clearMethod: PropertyKey,
  ): GlobeInstance => {
    const stage = input.sharedFailureDomain ? "shared-primitive-application" as const : "layer-application" as const;
    const key = layerErrorKey(input.layerId, stage);
    return guardObjectMethods(globe, {
      dataMethod,
      clearMethod,
      onSuccess: () => clearLayerApplicationError(key),
      onFailure: (error, cleanupError) => {
        if (cleanupError && onRenderFailure) {
          // A guard that cannot clear its primitive cannot honestly claim layer deactivation.
          // Escalate only that un-isolatable case to the truthful root fallback.
          console.error("Godseye guarded layer cleanup failed after application fault", cleanupError);
          const detail = `${normalizeLayerErrorMessage(error)}; primitive cleanup failed: ${normalizeLayerErrorMessage(cleanupError)}`;
          onRenderFailure(createGlobeRootFailure("runtime-error", new Error(detail)));
          return;
        }
        recordLayerApplicationError(input, error);
      },
    });
  }, [clearLayerApplicationError, onRenderFailure, recordLayerApplicationError]);

  useEffect(() => {
    let active = true;
    void loadGodseyeWasm().then((core) => { if (active) setWasmCore(core); });
    return () => { active = false; };
  }, []);

  const affectedCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) {
      const key = normalizeCountryKey(event.country);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const synonym = COUNTRY_SYNONYMS[key];
      if (synonym) counts.set(synonym, (counts.get(synonym) ?? 0) + 1);
    }
    return counts;
  }, [events]);

  const countryFeatures = useMemo((): CountryFeature[] => countryChoropleth?.polygons.map((polygon) => polygon.feature as CountryFeature) ?? [], [countryChoropleth]);

  const borderPathsPreparation = useMemo(() => guardLayerPreparation(
    (): BorderPath[] => countryFeatures.flatMap((feature) => {
      const names = [feature.properties.NAME, feature.properties.ADMIN]
        .filter((name): name is string => Boolean(name))
        .map(normalizeCountryKey);
      const count = Math.max(0, ...names.map((name) => affectedCountries.get(name) ?? 0));
      return borderPathsFromFeature(feature).map((path) => ({
        ...path,
        intensity: Math.min(1, count / 90),
      }));
    }),
    () => [],
  ), [affectedCountries, countryFeatures]);
  const borderPaths = borderPathsPreparation.value;

  const detailLevel = detailLevelForAltitude(viewFocus.altitude);
  const renderProfile = useMemo(() => globeRenderQualityProfile(qualityTier, detailLevel), [qualityTier, detailLevel]);
  // H3 aggregation is computed over the complete filtered/playback population before any
  // viewport or frame-budget culling. Camera panning therefore cannot change membership, and
  // cluster counts remain export/filter truthful. The resident WASM index is still used where
  // it is semantically valid: the one-to-one raw-point regime. In clustered mode the adaptive
  // candidates are already aggregated glyphs, so raw-incident WASM pages cannot represent them;
  // glyph selection remains deterministic and bounded instead of truncating aggregation input.
  const incidentClusterPreparation = useMemo(() => guardLayerPreparation(
    () => buildIncidentClusterModel(events),
    () => emptyIncidentClusterModel(events.length),
  ), [events]);
  const incidentClusterModel = incidentClusterPreparation.value;
  const incidentGlyphPreparation = useMemo(() => guardLayerPreparation(
    () => incidentGlyphFrameForAltitude(incidentClusterModel, viewFocus.altitude),
    () => emptyIncidentGlyphFrame(events.length),
  ), [incidentClusterModel, viewFocus.altitude, events.length]);
  const incidentGlyphFrame = incidentGlyphPreparation.value;
  const incidentClusteringActive = incidentGlyphFrame.clusteringActive;
  const selectedPopulationEvent = useMemo(() => {
    if (!selectedEvent) return null;
    return events.find((event) => event.id === selectedEvent.id) ?? null;
  }, [events, selectedEvent]);
  const spatiallyRenderableEvents = useMemo(() => events.filter(incidentHasH3AssignableCoordinates), [events]);
  const selectedIncidentGlyph = useMemo(() => {
    if (!selectedPopulationEvent) return null;
    const matches = incidentGlyphFrame.glyphsByEventId.get(selectedPopulationEvent.id) ?? [];
    return matches.find((glyph) => glyph.glyphKind === "event" ? glyph.event === selectedPopulationEvent : glyph.cluster.members.includes(selectedPopulationEvent)) ?? matches[0] ?? null;
  }, [incidentGlyphFrame, selectedPopulationEvent]);
  const wasmIncidentPriorityOrder = useMemo(
    () => incidentClusteringActive ? null : wasmCore?.prepareIncidentEvents(spatiallyRenderableEvents) ?? null,
    [wasmCore, spatiallyRenderableEvents, incidentClusteringActive],
  );
  const rawIncidentSelection = useMemo((): AdaptiveViewportSelection<ConflictEvent> | null => {
    if (incidentClusteringActive) return null;
    const preserve = selectedPopulationEvent && incidentHasH3AssignableCoordinates(selectedPopulationEvent) ? [selectedPopulationEvent] : [];
    const cap = renderProfile.caps.incidents;
    if (wasmCore && wasmIncidentPriorityOrder && wasmCore.incidentStoreMatches(spatiallyRenderableEvents)) {
      const queryCap = Math.min(spatiallyRenderableEvents.length, Math.max(0, Math.floor(cap)) + preserve.length);
      const page = wasmCore.queryIncidentViewport({
        focusLat: viewFocus.lat,
        focusLng: viewFocus.lng,
        radiusDegrees: viewportRadiusDegreesForDetail(detailLevel),
        cap: queryCap,
      });
      const accelerated = page
        ? selectAdaptiveEventsFromSpatialPage(spatiallyRenderableEvents, wasmIncidentPriorityOrder, page, { cap, preserve })
        : null;
      if (accelerated) return accelerated;
    }
    return selectAdaptiveEvents(
      spatiallyRenderableEvents,
      viewFocus.lat,
      viewFocus.lng,
      detailLevel,
      cap,
      preserve,
    );
  }, [incidentClusteringActive, spatiallyRenderableEvents, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.incidents, selectedPopulationEvent, wasmCore, wasmIncidentPriorityOrder]);
  const eventGlyphByRecord = useMemo(() => {
    const map = new Map<ConflictEvent, IncidentRenderGlyph>();
    for (const glyph of incidentGlyphFrame.glyphs) if (glyph.glyphKind === "event") map.set(glyph.event, glyph);
    return map;
  }, [incidentGlyphFrame]);
  const incidentGlyphSelection = useMemo((): AdaptiveViewportSelection<IncidentRenderGlyph> => {
    if (incidentClusteringActive) {
      return selectViewportAdaptiveItems(incidentGlyphFrame.glyphs, {
        focusLat: viewFocus.lat,
        focusLng: viewFocus.lng,
        detailLevel,
        cap: renderProfile.caps.incidents,
        preserve: selectedIncidentGlyph ? [selectedIncidentGlyph] : [],
        keyOf: (glyph) => glyph.key,
      });
    }
    const raw = rawIncidentSelection;
    if (!raw) {
      return {
        selected: [], total: 0, rendered: 0, sourceRendered: 0, omitted: 0,
        viewportCandidates: 0, outsideViewport: 0, forcedIncluded: 0, cap: renderProfile.caps.incidents,
      };
    }
    const selected = raw.selected.map((event) => eventGlyphByRecord.get(event)).filter((glyph): glyph is IncidentRenderGlyph => Boolean(glyph));
    return { ...raw, selected };
  }, [incidentClusteringActive, incidentGlyphFrame, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.incidents, selectedIncidentGlyph, rawIncidentSelection, eventGlyphByRecord]);
  const interactiveIncidentGlyphs = incidentGlyphSelection.selected;
  const interactiveEvents = useMemo(() => interactiveIncidentGlyphs.flatMap((glyph) => glyph.glyphKind === "event" ? [glyph.event] : []), [interactiveIncidentGlyphs]);
  const renderedIncidentClusters = useMemo(() => interactiveIncidentGlyphs.flatMap((glyph) => glyph.glyphKind === "cluster" ? [glyph.cluster] : []), [interactiveIncidentGlyphs]);
  const incidentRenderLedger = useMemo(() => incidentRenderAccount(incidentGlyphFrame, incidentGlyphSelection), [incidentGlyphFrame, incidentGlyphSelection]);

  // Spatial-uncertainty geometry is independently budgeted; central incident points stay clickable even when their rings/reticles are culled. The exact count
  // is disclosed in the adaptive render ledger rather than hidden as a styling limitation.
  const incidentUncertaintyPreparation = useMemo(() => guardLayerPreparation(
    () => events.flatMap((event) => {
      const assessment = incidentSpatialAssessmentFor(event);
      return assessment.requiresUncertaintyGeometry ? [{ event, assessment }] : [];
    }),
    () => [],
  ), [events]);
  const incidentUncertaintyCandidates = incidentUncertaintyPreparation.value;
  const incidentUncertaintySelection = useMemo(() => {
    const renderedIncidentIds = new Set(interactiveEvents.map((event) => event.id));
    const pool = incidentUncertaintyCandidates.filter(({ event }) => renderedIncidentIds.has(event.id));
    const ordered = [...pool].sort((a, b) =>
      Number(b.event.id === selectedEvent?.id) - Number(a.event.id === selectedEvent?.id)
      || (b.assessment.scaleRank - a.assessment.scaleRank)
      || (b.event.intensity - a.event.intensity)
      || (b.event.occurredAt - a.event.occurredAt)
      || a.event.id.localeCompare(b.event.id)
    );
    const cap = renderProfile.caps.incidentUncertainty;
    let rendered = ordered.slice(0, cap);
    const selectedCandidate = selectedEvent ? ordered.find(({ event }) => event.id === selectedEvent.id) : undefined;
    let forcedIncluded = 0;
    if (selectedCandidate && !rendered.some(({ event }) => event.id === selectedCandidate.event.id)) {
      rendered = rendered.length > 0 ? [...rendered.slice(0, Math.max(0, cap - 1)), selectedCandidate] : [selectedCandidate];
      forcedIncluded = 1;
    }
    return {
      candidates: incidentUncertaintyCandidates,
      rendered,
      account: {
        // The ledger measures uncertainty-geometry culling among the incident points that are
        // themselves renderable. Incident-point viewport/capacity omissions are accounted in the
        // separate incidents ledger, so they are not silently double-counted as uncertainty culling.
        ...accountForCappedLayer(pool.length, rendered.length, cap),
        forcedIncluded,
      },
    };
  }, [incidentUncertaintyCandidates, interactiveEvents, renderProfile.caps.incidentUncertainty, selectedEvent]);
  const incidentUncertaintyPaths = useMemo((): BorderPath[] => incidentUncertaintySelection.rendered.flatMap(({ event }) =>
    buildIncidentUncertaintyGeometry(event.lat, event.lng, incidentSpatialAssessmentFor(event), 0.009).map((geometry) => incidentUncertaintyPath(event, geometry))
  ), [incidentUncertaintySelection]);


  const clusteredIncidentMemberIds = useMemo(() => new Set(incidentGlyphFrame.clusters.flatMap((cluster) => cluster.memberIds)), [incidentGlyphFrame]);
  const alertCandidates = useMemo(() => {
    return [...spatiallyRenderableEvents]
      // Cluster members are represented once by their exact-count glyph. Critical/high
      // singleton events retain alert treatment; selected clustered events remain visible
      // through force-inclusion of their containing cluster rather than a second raw marker.
      .filter((event) => !clusteredIncidentMemberIds.has(event.id))
      .filter((event) => event.severity === "critical" || event.severity === "high")
      .sort((a, b) => (b.intensity - a.intensity) || (b.occurredAt - a.occurredAt) || a.id.localeCompare(b.id));
  }, [spatiallyRenderableEvents, clusteredIncidentMemberIds]);
  const alertEvents = useMemo(() => alertCandidates.slice(0, renderProfile.caps.htmlAlertMarkers), [alertCandidates, renderProfile.caps.htmlAlertMarkers]);
  // The exact array handed to the HTML-elements layer, so omission accounting counts what renders.
  const htmlAlertEvents = useMemo(() => (
    selectedPopulationEvent && incidentHasH3AssignableCoordinates(selectedPopulationEvent) && !alertEvents.some((event) => event.id === selectedPopulationEvent.id) && !clusteredIncidentMemberIds.has(selectedPopulationEvent.id)
      ? [...alertEvents, selectedPopulationEvent]
      : alertEvents
  ), [alertEvents, selectedPopulationEvent, clusteredIncidentMemberIds]);

  // TLE parsing is exact per catalog entry, so satrecs are memoized per snapshot and only the
  // (much cheaper) propagation step repeats on each cadence tick.
  const satelliteRecords = useMemo(() => {
    return satellites.flatMap((item) => {
      try {
        const record = twoline2satrec(item.line1, item.line2);
        return [{ item, record }];
      } catch {
        return [];
      }
    });
  }, [satellites]);

  // Adaptive propagation cadence: orbital layers re-propagate on the tier-scaled interval, and
  // not at all while the layer is hidden or the tab is invisible. Re-enabling the layer or a
  // tier transition re-creates the timer and refreshes positions immediately, so re-shown
  // positions are never stale by more than one frame.
  const [orbitTick, setOrbitTick] = useState(() => Date.now());
  const orbitalLayerEnabled = layers.orbitalAssets;
  useEffect(() => {
    if (!orbitalLayerEnabled) return;
    // Deferred rather than synchronous so the refresh does not cascade inside the effect pass;
    // it still lands well before the first cadence tick would.
    const immediate = window.setTimeout(() => setOrbitTick(Date.now()), 0);
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      setOrbitTick(Date.now());
    }, satellitePropagationIntervalMs(qualityTier));
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(interval);
    };
  }, [orbitalLayerEnabled, qualityTier]);

  const satellitePositions = useMemo(() => {
    const now = new Date(orbitTick);
    return satelliteRecords.flatMap(({ item, record }) => {
      try {
        const propagated = propagate(record, now);
        if (!propagated?.position) return [];
        const geodetic = eciToGeodetic(propagated.position, gstime(now));
        const lat = degreesLat(geodetic.latitude);
        const lng = degreesLong(geodetic.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
        return [{ ...item, lat, lng, altitudeKm: geodetic.height }];
      } catch {
        return [];
      }
    });
  }, [satelliteRecords, orbitTick]);
  const satelliteParseFailureCount = satellites.length - satelliteRecords.length;
  const satellitePropagationFailureCount = Math.max(0, satelliteRecords.length - satellitePositions.length);
  const satelliteIntegrityDropped = satelliteParseFailureCount + satellitePropagationFailureCount;

  const militaryTransportPreparation = useMemo(() => guardLayerPreparation(
    () => {
      const result = classifyTransportRecords(
        militaryAircraft,
        (item) => item.lastContact ?? null,
        DOMAIN_FRESHNESS_POLICIES["military-aviation"],
        freshnessNowMs,
        "military position contact",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: result.entries.filter((entry) => entry.renderPosition).map((entry) => entry.record),
      };
    },
    () => {
      const result = classifyTransportRecords(
        [] as MilitaryAircraft[],
        (item) => item.lastContact ?? null,
        DOMAIN_FRESHNESS_POLICIES["military-aviation"],
        freshnessNowMs,
        "military position contact",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: [] as MilitaryAircraft[],
      };
    },
  ), [militaryAircraft, freshnessNowMs]);
  const militaryTransport = militaryTransportPreparation.value;
  const civilTransportPreparation = useMemo(() => guardLayerPreparation(
    () => {
      const result = classifyTransportRecords(
        aircraft,
        (item) => item.lastContact,
        DOMAIN_FRESHNESS_POLICIES["civil-aviation"],
        freshnessNowMs,
        "civil position contact",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: result.entries.filter((entry) => entry.renderPosition).map((entry) => entry.record),
      };
    },
    () => {
      const result = classifyTransportRecords(
        [] as OsintAircraft[],
        (item) => item.lastContact,
        DOMAIN_FRESHNESS_POLICIES["civil-aviation"],
        freshnessNowMs,
        "civil position contact",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: [] as OsintAircraft[],
      };
    },
  ), [aircraft, freshnessNowMs]);
  const civilTransport = civilTransportPreparation.value;
  const vesselTransportPreparation = useMemo(() => guardLayerPreparation(
    () => {
      const result = classifyTransportRecords(
        vessels,
        (item) => item.timestamp,
        DOMAIN_FRESHNESS_POLICIES["ais-vessel"],
        freshnessNowMs,
        "AIS position report",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: result.entries.filter((entry) => entry.renderPosition).map((entry) => entry.record),
      };
    },
    () => {
      const result = classifyTransportRecords(
        [] as OsintVessel[],
        (item) => item.timestamp,
        DOMAIN_FRESHNESS_POLICIES["ais-vessel"],
        freshnessNowMs,
        "AIS position report",
      );
      return {
        ...result,
        byRecord: new Map(result.entries.map((entry) => [entry.record, entry])),
        renderableRecords: [] as OsintVessel[],
      };
    },
  ), [vessels, freshnessNowMs]);
  const vesselTransport = vesselTransportPreparation.value;

  const militarySelection = useMemo(() => selectViewportAdaptiveItems(militaryTransport.renderableRecords, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.militaryAircraft,
    preserve: selectedMilitaryAircraft && militaryTransport.byRecord.get(selectedMilitaryAircraft)?.renderPosition === true ? [selectedMilitaryAircraft] : [],
    keyOf: (item) => item.id,
  }), [militaryTransport, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.militaryAircraft, selectedMilitaryAircraft]);
  const civilAircraftSelection = useMemo(() => selectViewportAdaptiveItems(civilTransport.renderableRecords, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.civilAircraft,
    preserve: selectedCivilAircraft && civilTransport.byRecord.get(selectedCivilAircraft)?.renderPosition === true ? [selectedCivilAircraft] : [],
    keyOf: (item) => item.id,
  }), [civilTransport, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.civilAircraft, selectedCivilAircraft]);
  const vesselSelection = useMemo(() => selectViewportAdaptiveItems(vesselTransport.renderableRecords, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.vessels,
    preserve: selectedVessel && vesselTransport.byRecord.get(selectedVessel)?.renderPosition === true ? [selectedVessel] : [],
    keyOf: (item) => item.id,
  }), [vesselTransport, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.vessels, selectedVessel]);

  const aircraftTracks = useMemo(() => {
    const selected = militarySelection.selected.filter((item) => militaryTransport.byRecord.get(item)?.projectTrack === true);
    const wasmTracks = wasmCore?.aircraftTrackGeometry(selected);
    if (!wasmTracks) {
      return selected.flatMap((item) => {
        const state = militaryTransport.byRecord.get(item)?.assessment.state ?? "unknown";
        const path = transportTrackPath(item, item, "PROJECTED MILITARY TRACK", "#b8c29a", renderProfile.trackSampleCount, 70, 0.28, item.callsign, `short-horizon dead reckoning from ${state} contact`);
        return path ? [path] : [];
      });
    }
    return wasmTracks.flatMap((track) => {
      const item = selected[track.sourceIndex];
      if (!item) return [];
      // Same identity-stability contract as transportTrackPath: the wrapper object must not be
      // rebuilt per camera-density recompute, or the shared paths layer re-interpolates it.
      let forOwner = wasmTrackPathCache.get(item);
      if (!forOwner) {
        forOwner = new Map();
        wasmTrackPathCache.set(item, forOwner);
      }
      const state = militaryTransport.byRecord.get(item)?.assessment.state ?? "unknown";
      const cacheKey = `${renderProfile.trackSampleCount}|${state}`;
      const cached = forOwner.get(cacheKey);
      if (cached) return [cached];
      const path: BorderPath = {
        points: resampleTrackPoints(track.points, renderProfile.trackSampleCount),
        intensity: 0,
        kind: "aircraft" as const,
        trackColor: "#b8c29a",
        tooltip: `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#b8c29a">PROJECTED MILITARY TRACK</div><div class="godseye-tooltip__title">${escapeHtml(item.callsign)}</div><div class="godseye-tooltip__meta">${Math.round(item.speed ?? 0)} kt · ${Math.round(item.track ?? 0)}° · Rust/WASM dead reckoning from ${state} contact</div></div>`,
      };
      forOwner.set(cacheKey, path);
      return [path];
    });
  }, [militarySelection, militaryTransport, wasmCore, renderProfile.trackSampleCount]);
  const civilAircraftTracks = useMemo(() => civilAircraftSelection.selected.filter((item) => civilTransport.byRecord.get(item)?.projectTrack === true).flatMap((item) => {
    const state = civilTransport.byRecord.get(item)?.assessment.state ?? "unknown";
    const path = transportTrackPath(item, item, "PROJECTED CIVIL AVIATION TRACK", "#9fb7a8", renderProfile.trackSampleCount, 90, 0.2, item.callsign, `short-horizon dead reckoning from ${state} contact`);
    return path ? [path] : [];
  }), [civilAircraftSelection, civilTransport, renderProfile.trackSampleCount]);
  const vesselTracks = useMemo(() => vesselSelection.selected.filter((item) => vesselTransport.byRecord.get(item)?.projectTrack === true).flatMap((item) => {
    const input = { lat: item.lat, lng: item.lng, track: item.course, speed: item.speed };
    const state = vesselTransport.byRecord.get(item)?.assessment.state ?? "unknown";
    const path = transportTrackPath(item, input, "PROJECTED VESSEL TRACK", "#7da6a1", renderProfile.trackSampleCount, 3, 3.5, item.name, `short-horizon dead reckoning from ${state} AIS report`);
    return path ? [path] : [];
  }), [vesselSelection, vesselTransport, renderProfile.trackSampleCount]);

  // Each cell's reticle path is built once per snapshot and carried on the center record, so
  // viewport re-selection never rebuilds unchanged h3 boundary geometry in the shared paths layer.
  const gpsInterferencePreparation = useMemo(() => guardLayerPreparation(
    () => gpsInterference.map((cell) => {
      const [lat, lng] = cellToLatLng(cell.hex);
      const boundary = cellToBoundary(cell.hex);
      const ring = [...boundary, boundary[0]];
      const path: BorderPath = {
        points: ring.map(([pointLat, pointLng]) => [pointLat, pointLng, 0.0065] as [number, number, number]),
        intensity: cell.affectedShare,
        kind: "gps" as const,
        tooltip: gpsInterferenceTooltip(cell),
        gpsCell: cell,
      };
      return { ...cell, lat, lng, path };
    }),
    () => [],
  ), [gpsInterference]);
  const gpsInterferenceCenters = gpsInterferencePreparation.value;
  const gpsSelection = useMemo(() => selectViewportAdaptiveItems(gpsInterferenceCenters, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.gpsInterference,
  }), [gpsInterferenceCenters, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.gpsInterference]);
  const gpsInterferencePaths = useMemo((): BorderPath[] => gpsSelection.selected.map((cell) => cell.path), [gpsSelection]);
  const internetOutagePreparation = useMemo(() => guardLayerPreparation(
    () => buildInternetOutageMarkers(internetOutages),
    () => [],
  ), [internetOutages]);
  const internetOutageMarkers = internetOutagePreparation.value;
  const internetOutageSelection = useMemo(() => selectViewportAdaptiveItems(internetOutageMarkers, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.internetOutages,
  }), [internetOutageMarkers, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.internetOutages]);
  const internetOutagePaths = useMemo(() => internetOutageReticlePaths(internetOutageSelection.selected), [internetOutageSelection]);
  const gdeltNewsPreparation = useMemo(() => guardLayerPreparation(
    () => buildGdeltNewsMarkers(gdeltGeoNews).sort((a, b) =>
      (GDELT_NEWS_PRECISION_RANK[b.coordinatePrecision] - GDELT_NEWS_PRECISION_RANK[a.coordinatePrecision])
      || (b.articles.length - a.articles.length)
      || b.latestSlotTime.localeCompare(a.latestSlotTime)
      || a.key.localeCompare(b.key)
    ),
    () => [],
  ), [gdeltGeoNews]);
  const gdeltNewsMarkers = gdeltNewsPreparation.value;
  const gdeltNewsSelection = useMemo(() => selectViewportAdaptiveItems(gdeltNewsMarkers, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.gdeltGeoNews,
  }), [gdeltNewsMarkers, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.gdeltGeoNews]);
  const reliefwebPreparation = useMemo(() => guardLayerPreparation(
    () => buildReliefWebMarkers(reliefwebRecords),
    () => [],
  ), [reliefwebRecords]);
  const reliefwebMarkers = reliefwebPreparation.value;
  const reliefwebSelection = useMemo(() => selectViewportAdaptiveItems(reliefwebMarkers, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.reliefwebHumanitarian,
  }), [reliefwebMarkers, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.reliefwebHumanitarian]);
  const naturalSelection = useMemo(() => selectViewportAdaptiveItems(naturalEvents, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.naturalEvents,
  }), [naturalEvents, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.naturalEvents]);
  const gdeltReferencePaths = useMemo((): BorderPath[] => gdeltNewsSelection.selected.flatMap((marker) => {
    const centroid = GDELT_NEWS_PRECISION_RANK[marker.coordinatePrecision] === 1;
    return referenceRingPaths(
      marker.lat,
      marker.lng,
      "gdeltReference",
      NON_INCIDENT_SPATIAL_SEMANTICS.gdeltGeoNews.spatialMeaning,
      gdeltNewsTooltip(marker, freshnessNowMs),
      centroid ? 45 : 26,
      centroid ? 10 : 16,
      centroid ? 0.46 : 0.24,
    );
  }), [gdeltNewsSelection, freshnessNowMs]);
  const reliefwebReferencePaths = useMemo((): BorderPath[] => reliefwebSelection.selected.flatMap((marker) =>
    referenceRingPaths(marker.lat, marker.lng, "reliefwebReference", NON_INCIDENT_SPATIAL_SEMANTICS.reliefwebHumanitarian.spatialMeaning, reliefwebTooltip(marker, freshnessNowMs), 62, 8, 0.56)
  ), [reliefwebSelection, freshnessNowMs]);
  const naturalCautionPaths = useMemo((): BorderPath[] => naturalSelection.selected.flatMap((event) => {
    const assessment = classifyNaturalEventSpatialPrecision(event);
    const caution = assessment.requiresCautionGeometry;
    const eyebrow = caution ? "ENVIRONMENTAL COORDINATE CAUTION" : "ENVIRONMENTAL POINT REFERENCE";
    const color = caution ? "#e2b75e" : "#009E73";
    return referenceRingPaths(event.lat, event.lng, caution ? "naturalCaution" : "naturalReference", assessment.coordinateMeaning, `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:${color}">${eyebrow}</div><div class="godseye-tooltip__title">${escapeHtml(event.title)}</div><div class="godseye-tooltip__meta">${escapeHtml(assessment.coordinateMeaning)}</div><div class="godseye-tooltip__meta">${escapeHtml(event.coordinateNote ?? assessment.label)}</div></div>`, caution ? 34 : 24, caution ? 16 : 12, caution ? 0.3 : 0.24);
  }), [naturalSelection]);
  const satelliteSelection = useMemo(() => selectViewportAdaptiveItems(satellitePositions, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.satellites,
  }), [satellitePositions, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.satellites]);
  const launchSelection = useMemo(() => selectViewportAdaptiveItems(launches, {
    focusLat: viewFocus.lat,
    focusLng: viewFocus.lng,
    detailLevel,
    cap: renderProfile.caps.launches,
  }), [launches, viewFocus.lat, viewFocus.lng, detailLevel, renderProfile.caps.launches]);
  const signalArcPreparation = useMemo(() => guardLayerPreparation(
    () => buildSignalArcs(events, theaters, selectedTheater, renderProfile.caps.signalArcs),
    () => ({ arcs: [] as SignalArc[], candidateCount: 0 }),
  ), [events, theaters, selectedTheater, renderProfile.caps.signalArcs]);
  const signalArcSelection = signalArcPreparation.value;
  const signalArcs = signalArcSelection.arcs;
  const militaryRetention = retentionForLayer(layerFreshness, "aircraft");
  const civilRetention = retentionForLayer(layerFreshness, "civilAviation");
  const vesselRetention = retentionForLayer(layerFreshness, "maritime");
  const orbitalRetention = retentionForLayer(layerFreshness, "orbitalAssets");
  const environmentalRetention = retentionForLayer(layerFreshness, "environmental");
  const gpsRetention = retentionForLayer(layerFreshness, "gpsInterference");
  const internetOutageRetention = retentionForLayer(layerFreshness, "internetOutages");
  const gdeltRetention = retentionForLayer(layerFreshness, "gdeltGeoNews");
  const reliefwebRetention = retentionForLayer(layerFreshness, "reliefwebHumanitarian");

  // Initialize the WebGL globe and the cinematic Earth rendering stack.
  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    const probe = document.createElement("canvas");
    const hasWebgl = Boolean(probe.getContext("webgl2") || probe.getContext("webgl"));
    if (!hasWebgl) {
      onRenderFailure?.(createGlobeRootFailure("webgl-unavailable"));
      return;
    }

    let globe: GlobeInstance;
    let renderer: ReturnType<GlobeInstance["renderer"]>;
    try {
      globe = new Globe(container, {
        animateIn: false,
        rendererConfig: {
          antialias: qualityTierRef.current === "full" || qualityTierRef.current === "balanced",
          alpha: false,
          powerPreference: "high-performance",
        },
      })
        .backgroundImageUrl(assetPath("/textures/night-sky.png"))
        .showAtmosphere(true)
        .atmosphereColor("#58c7ff")
        .atmosphereAltitude(0.145)
        .width(container.clientWidth)
        .height(container.clientHeight)
        .pointOfView(getInitialCameraRef.current?.() ?? { lat: 24, lng: 12, altitude: 2.25 });

      if (visualMode === "satellite") {
        globe
          .globeTileEngineUrl((x, y, level) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${level}/${y}/${x}`)
          .globeTileEngineMaxLevel(globeRenderQualityProfile(qualityTierRef.current, 0).satelliteTileMaxLevel);
      }

      renderer = globe.renderer();
    } catch (error) {
      console.error("Godseye globe root initialization failed", error);
      onRenderFailure?.(createGlobeRootFailure("initialization-error", error));
      return;
    }

    globeRef.current = globe;

    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = visualMode === "satellite" ? 0.84 : 0.92;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setPixelRatio(resolveAdaptivePixelRatio(window.devicePixelRatio || 1, globe.pointOfView().altitude ?? 2.2, qualityTierRef.current));
    const handleWebglContextLost = (event: Event) => {
      event.preventDefault();
      onRenderFailure?.(createGlobeRootFailure("runtime-error", new Error("WebGL context lost by the browser or GPU driver")));
    };
    renderer.domElement.addEventListener("webglcontextlost", handleWebglContextLost);

    if (visualMode === "satellite") {
      for (const light of globe.lights()) {
        if (light.type === "AmbientLight") light.intensity = 1.55;
        if (light.type === "DirectionalLight") light.intensity = 1.05;
      }
    }

    const composer = globe.postProcessingComposer();
    const bloomPass = new UnrealBloomPass(
      new Vector2(container.clientWidth, container.clientHeight),
      visualMode === "satellite" ? 0.16 : 0.3,
      0.32,
      0.68
    );
    bloomPass.enabled = qualityTierRef.current === "full" || qualityTierRef.current === "balanced";
    bloomPassRef.current = bloomPass;
    composer.addPass(bloomPass);

    const controls = globe.controls();
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.48;
    controls.zoomSpeed = 0.72;
    controls.panSpeed = 0.35;
    controls.minDistance = 118;
    controls.maxDistance = 430;

    let activePixelRatio = 0;
    let lastFocusUpdate = 0;
    globe.onZoom((pov) => {
      const altitude = pov.altitude ?? 2.2;
      const desiredPixelRatio = resolveAdaptivePixelRatio(window.devicePixelRatio || 1, altitude, qualityTierRef.current);
      if (Math.abs(desiredPixelRatio - activePixelRatio) > 0.08) {
        activePixelRatio = desiredPixelRatio;
        renderer.setPixelRatio(desiredPixelRatio);
      }
      materialRef.current?.uniforms.globeRotation.value.set(pov.lng ?? 0, pov.lat ?? 0);
      if (
        typeof pov.lat === "number" && Number.isFinite(pov.lat)
        && typeof pov.lng === "number" && Number.isFinite(pov.lng)
        && Number.isFinite(altitude)
      ) {
        onCameraChangeRef.current?.({ lat: pov.lat, lng: pov.lng, altitude });
      }
      const now = performance.now();
      if (now - lastFocusUpdate < 140) return;
      lastFocusUpdate = now;
      setViewFocus((current) => {
        const centerDelta = Math.abs((pov.lat ?? 0) - current.lat) + Math.abs((pov.lng ?? 0) - current.lng);
        const altitudeDelta = Math.abs(altitude - current.altitude);
        if (altitude < 1.55 && (centerDelta > 3 || altitudeDelta > 0.12)) {
          return { lat: pov.lat ?? current.lat, lng: pov.lng ?? current.lng, altitude };
        }
        if (altitudeDelta > 0.16) return { ...current, altitude };
        return current;
      });
    });

    const resizeObserver = new ResizeObserver(() => {
      if (!containerRef.current || !globeRef.current) return;
      globeRef.current.width(containerRef.current.clientWidth);
      globeRef.current.height(containerRef.current.clientHeight);
    });
    resizeObserver.observe(container);

    let cancelled = false;
    let solarInterval = 0;

    if (visualMode === "cinematic") {
      const textureLoader = new TextureLoader();
      Promise.all([
        textureLoader.loadAsync(assetPath("/textures/earth-blue-marble.jpg")),
        textureLoader.loadAsync(assetPath("/textures/earth-night.jpg")),
        textureLoader.loadAsync(assetPath("/textures/earth-water.png")),
        textureLoader.loadAsync(assetPath("/textures/earth-topology.png")),
      ]).then(([dayTexture, nightTexture, waterTexture, bumpTexture]) => {
        if (cancelled || !globeRef.current) return;
        const maxAnisotropy = globeRef.current.renderer().capabilities.getMaxAnisotropy();
        const textureAnisotropy = resolveTextureAnisotropy(qualityTierRef.current, detailLevelForAltitude(globeRef.current.pointOfView().altitude ?? 2.2), maxAnisotropy);
        dayTexture.colorSpace = SRGBColorSpace;
        nightTexture.colorSpace = SRGBColorSpace;
        waterTexture.colorSpace = SRGBColorSpace;
        dayTexture.anisotropy = textureAnisotropy;
        nightTexture.anisotropy = textureAnisotropy;
        waterTexture.anisotropy = textureAnisotropy;
        bumpTexture.anisotropy = textureAnisotropy;

        earthTexturesRef.current = [dayTexture, nightTexture, waterTexture, bumpTexture];
        const material = createDayNightMaterial(dayTexture, nightTexture, waterTexture, bumpTexture);
        const setSunPosition = () => {
          material.uniforms.sunPosition.value.set(...solarPositionAt(new Date()));
        };
        setSunPosition();
        solarInterval = window.setInterval(setSunPosition, 60000);
        materialRef.current = material;
        globeRef.current.globeMaterial(material);
        const pov = globeRef.current.pointOfView();
        material.uniforms.globeRotation.value.set(pov.lng ?? 0, pov.lat ?? 0);
      }).catch((error) => console.error("Unable to initialize Earth shader", error));
    }

    // Volumetric-feeling cloud shell. Minimal devices skip the large texture/geometry entirely.
    const initialCloudSegments = globeRenderQualityProfile(qualityTierRef.current, 0).cloudSegments;
    if (initialCloudSegments > 0) new TextureLoader().load(assetPath("/textures/clouds.png"), (cloudTexture) => {
      if (cancelled || !globeRef.current) return;
      cloudTexture.colorSpace = SRGBColorSpace;
      const clouds = new Mesh(
        new SphereGeometry(globe.getGlobeRadius() * 1.0065, initialCloudSegments, initialCloudSegments),
        new MeshPhongMaterial({
          map: cloudTexture,
          transparent: true,
          opacity: visualMode === "satellite" ? 0.07 : 0.17,
          depthWrite: false,
          side: DoubleSide,
        })
      );
      cloudsRef.current = clouds;
      globe.scene().add(clouds);
    });

    // Orbital assets and scan-link lines. These are intentionally subtle: they read as
    // operational infrastructure rather than decorative sci-fi clutter.
    const orbitalCleanup = (() => {
      const scene = globe.scene();
      const radius = globe.getGlobeRadius();
      const orbitDefinitions: Array<{ radius: number; inclination: number; speed: number; phase: number; color: string }> = [];
      const orbitObjects: {
        mesh: Mesh;
        orbitLine: LineLoop;
        beam: Line;
        beamGeometry: BufferGeometry;
        radius: number;
        inclination: number;
        speed: number;
        phase: number;
      }[] = [];

      for (const definition of orbitDefinitions) {
        const points: Vector3[] = [];
        for (let step = 0; step <= 160; step++) {
          const angle = (step / 160) * Math.PI * 2;
          points.push(buildOrbitPosition(definition.radius, angle, definition.inclination));
        }
        const orbitLine = new LineLoop(
          new BufferGeometry().setFromPoints(points),
          new LineBasicMaterial({
            color: new Color(definition.color),
            transparent: true,
            opacity: 0.075,
            blending: AdditiveBlending,
          })
        );
        scene.add(orbitLine);

        const satellite = new Mesh(
          new OctahedronGeometry(1.15, 0),
          new MeshBasicMaterial({ color: new Color(definition.color), transparent: true, opacity: 0.9 })
        );
        scene.add(satellite);

        const beamGeometry = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
        const beam = new Line(
          beamGeometry,
          new LineBasicMaterial({
            color: new Color(definition.color),
            transparent: true,
            opacity: 0.105,
            blending: AdditiveBlending,
          })
        );
        scene.add(beam);
        orbitObjects.push({ mesh: satellite, orbitLine, beam, beamGeometry, ...definition });
      }

      frameBudgetRef.current = new FrameBudgetController({ initialTier: deviceQualityTier });
      renderer.info.autoReset = false;
      renderer.info.reset();
      const rendererInfoProjector = createRendererInfoProjector();
      const framePerformanceMonitor = new FrameWindowMonitor();
      performanceTelemetryRef.current = primeRendererInfoTelemetry(renderer, rendererInfoProjector);
      const browserMemoryProbe = () => projectBrowserMemory((performance as { memory?: { usedJSHeapSize?: unknown; totalJSHeapSize?: unknown; jsHeapSizeLimit?: unknown } }).memory);
      let frame = 0;
      let previousFrameTime: number | null = null;
      let publishedWindows = 0;
      const animate = (frameTime: number) => {
        const now = performance.now();
        if (previousFrameTime !== null) {
          const frameDurationMs = frameTime - previousFrameTime;
          const transition = frameBudgetRef.current?.sample(frameDurationMs);
          if (transition) setRuntimeQualityTier((current) => current === transition.tier ? current : transition.tier);
          const monitorBeforeSample = framePerformanceMonitor.snapshot();
          const frameWindow = framePerformanceMonitor.sample(frameDurationMs);
          if (monitorBeforeSample.warmupRemaining > 0 && framePerformanceMonitor.snapshot().warmupRemaining === 0) {
            // Renderer counters must cover exactly the post-warmup measurement windows they are
            // displayed beside. Re-prime the monotonic frame baseline and reset interval counters
            // at the warmup boundary; otherwise the first window would silently include warmup work.
            rendererInfoProjector.prime(rendererInfoInputFrom(renderer));
            renderer.info.reset();
          }
          if (performanceTelemetryRef.current) {
            performanceTelemetryRef.current = sampleRendererInfoTelemetry(
              renderer,
              performanceTelemetryRef.current,
              rendererInfoProjector,
              framePerformanceMonitor.snapshot(),
              frameWindow,
              browserMemoryProbe,
            );
          }
        }
        previousFrameTime = frameTime;
        const completedWindows = frameBudgetRef.current?.snapshot().windowsCompleted ?? 0;
        if (completedWindows !== publishedWindows) {
          publishedWindows = completedWindows;
          setFrameWindowsCompleted((current) => current === completedWindows ? current : completedWindows);
          setPerformanceWindowSequence((current) => current + 1);
        }
        if (cloudsRef.current) {
          cloudsRef.current.rotation.y += reducedEffectsRef.current || qualityTierRef.current === "minimal" ? 0 : 0.000115;
          cloudsRef.current.visible = layersRef.current.clouds && !reducedEffectsRef.current && qualityTierRef.current !== "minimal";
          const altitude = globe.pointOfView().altitude ?? 2.2;
          const proximityFade = Math.min(1, Math.max(0.16, (altitude - 0.28) / 1.15));
          const baseOpacity = visualMode === "satellite" ? 0.07 : 0.17;
          const cloudMaterial = cloudsRef.current.material as MeshPhongMaterial;
          const cloudScale = globeRenderQualityProfile(qualityTierRef.current, 0).cloudOpacityScale;
          cloudMaterial.opacity = baseOpacity * proximityFade * cloudScale;
        }

        for (const orbit of orbitObjects) {
          const orbitalVisible = layersRef.current.orbitalAssets;
          orbit.mesh.visible = orbitalVisible;
          orbit.orbitLine.visible = orbitalVisible;
          orbit.beam.visible = orbitalVisible;
          const angle = orbit.phase + now * orbit.speed;
          const position = buildOrbitPosition(orbit.radius, angle, orbit.inclination);
          orbit.mesh.position.copy(position);
          orbit.mesh.rotation.x += 0.006;
          orbit.mesh.rotation.y += 0.009;

          const surfacePosition = position.clone().normalize().multiplyScalar(radius * 1.005);
          const positions = orbit.beamGeometry.attributes.position;
          positions.setXYZ(0, position.x, position.y, position.z);
          positions.setXYZ(1, surfacePosition.x, surfacePosition.y, surfacePosition.z);
          positions.needsUpdate = true;
        }

        frame = requestAnimationFrame(animate);
      };
      frame = requestAnimationFrame(animate);

      return () => cancelAnimationFrame(frame);
    })();

    return () => {
      cancelled = true;
      if (solarInterval) window.clearInterval(solarInterval);
      resizeObserver.disconnect();
      orbitalCleanup();
      disposeDayNightMaterial(materialRef.current);
      materialRef.current = null;
      if (cloudsRef.current) {
        cloudsRef.current.removeFromParent();
        cloudsRef.current.geometry.dispose();
        const cloudMaterial = cloudsRef.current.material;
        if (!Array.isArray(cloudMaterial)) {
          (cloudMaterial as MeshPhongMaterial).map?.dispose();
          cloudMaterial.dispose();
        }
        cloudsRef.current = null;
      }
      bloomPassRef.current = null;
      earthTexturesRef.current = [];
      frameBudgetRef.current = null;
      performanceTelemetryRef.current = null;
      renderer.domElement.removeEventListener("webglcontextlost", handleWebglContextLost);
      globe._destructor?.();
      globeRef.current = null;
    };
    // The globe is intentionally recreated only when the rendering mode changes.
    // Data layers are applied in separate effects below.
  }, [visualMode, onRenderFailure, deviceQualityTier]);

  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  // Auto rotation is controlled by the command deck.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.controls().autoRotate = autoRotate;
    globe.controls().autoRotateSpeed = 0.16;
  }, [autoRotate, visualMode]);

  // Camera focus requests from feed, theatre list, search or detail panels.
  useEffect(() => {
    if (!focusTarget || !globeRef.current) return;
    globeRef.current.pointOfView(
      { lat: focusTarget.lat, lng: focusTarget.lng, altitude: focusTarget.altitude },
      1650
    );
  }, [focusTarget]);

  // Shared transition/tooltip/click callbacks keep per-layer effects narrow and preserve point identity.
  const transitionMs = useCallback((duration: number) => reducedMotion ? 0 : duration, [reducedMotion]);
  const pointColor = useCallback((event: ConflictEvent) => SEVERITY_META[event.severity].color, []);
  const ringBeaconCandidates = useMemo(() => spatiallyRenderableEvents
    .filter((event) => !clusteredIncidentMemberIds.has(event.id))
    .filter((event) => event.severity === "critical" || event.severity === "high" || event.intensity > 0.62)
    .sort((a, b) => (b.intensity - a.intensity) || (b.occurredAt - a.occurredAt) || a.id.localeCompare(b.id)),
  [spatiallyRenderableEvents, clusteredIncidentMemberIds]);
  const ringBeaconEvents = useMemo(() => {
    const capped = ringBeaconCandidates.slice(0, renderProfile.caps.ringBeacons);
    return selectedPopulationEvent && incidentHasH3AssignableCoordinates(selectedPopulationEvent) && !clusteredIncidentMemberIds.has(selectedPopulationEvent.id) && !capped.some((event) => event.id === selectedPopulationEvent.id) ? [...capped, selectedPopulationEvent] : capped;
  }, [ringBeaconCandidates, renderProfile.caps.ringBeacons, selectedPopulationEvent, clusteredIncidentMemberIds]);
  const globeObjectTooltip = useCallback((point: GlobePointObject): string => {
        if ((point as GlobePointObject).objectKind === "aircraft") {
          const aircraft = point as MilitaryAircraft;
          const role = classifyAircraftRole(aircraft.aircraftType);
          const freshness = classifyTimestamp({ timestamp: aircraft.lastContact ?? null, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["military-aviation"], timeLabel: "position contact" });
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:${role.color}">${role.label.toUpperCase()}</div><div class="godseye-tooltip__title">${escapeHtml(aircraft.callsign)}</div><div class="godseye-tooltip__meta">${escapeHtml(aircraft.aircraftType || "Unknown type")} · ${aircraft.altitude ? `${aircraft.altitude.toLocaleString()} ft` : "altitude unknown"} · ADSB.lol</div>${freshnessTooltipHtml(freshness, "position contact")}<div class="godseye-tooltip__meta">${escapeHtml(transportPositionLanguage(freshness))}; dead-reckoning track projections are shown only for fresh/aging contacts.</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "civilAircraft") {
          const item = point as OsintAircraft;
          const freshness = classifyTimestamp({ timestamp: item.lastContact, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["civil-aviation"], timeLabel: "position contact" });
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#9fb7a8">${escapeHtml(item.operatorClass.toUpperCase())}</div><div class="godseye-tooltip__title">${escapeHtml(item.callsign)}</div><div class="godseye-tooltip__meta">${escapeHtml(item.originCountry || "Unknown origin")} · ${item.altitude ? `${item.altitude.toLocaleString()} ft` : "altitude unknown"} · ${item.speed ? `${item.speed} kt` : "speed unknown"} · OpenSky</div>${freshnessTooltipHtml(freshness, "position contact")}<div class="godseye-tooltip__meta">${escapeHtml(transportPositionLanguage(freshness))}; dead-reckoning track projections are shown only for fresh/aging contacts.</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "vessel") {
          const vessel = point as OsintVessel;
          const freshness = classifyTimestamp({ timestamp: vessel.timestamp, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["ais-vessel"], timeLabel: "AIS position report" });
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#7da6a1">${escapeHtml(vessel.vesselClass.toUpperCase())}</div><div class="godseye-tooltip__title">${escapeHtml(vessel.name)}</div><div class="godseye-tooltip__meta">MMSI ${vessel.mmsi} · ${vessel.speed != null ? `${vessel.speed.toFixed(1)} kt` : "speed unknown"} · ${escapeHtml(vessel.destination || "destination unavailable")} · AIS</div>${freshnessTooltipHtml(freshness, "AIS position report")}<div class="godseye-tooltip__meta">${escapeHtml(transportPositionLanguage(freshness))}; dead-reckoning track projections are shown only for fresh/aging reports.</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "satellite") {
          const satellite = point as OsintSatellite & { altitudeKm: number };
          const tle = assessTleFreshness(satellite.epoch ?? satellite.line1, freshnessNowMs);
          const epochExact = tle.epochMs !== null ? ` · epoch ${formatUtcExact(tle.epochMs)}` : "";
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#d8c77f">TRACKED ORBITAL OBJECT</div><div class="godseye-tooltip__title">${escapeHtml(satellite.name)}</div><div class="godseye-tooltip__meta">NORAD ${satellite.catalogNumber} · ${Math.round(satellite.altitudeKm).toLocaleString()} km · ${escapeHtml(satellite.group)} · CelesTrak TLE propagated client-side${epochExact}</div>${freshnessTooltipHtml(tle.assessment, "TLE epoch")}<div class="godseye-tooltip__meta">${escapeHtml(tle.propagationText)}. Position shown is model-derived ephemeris context, never a measured satellite position.</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "launch") {
          const launch = point as OsintLaunch;
          const schedule = assessLaunchSchedule(launch.net, freshnessNowMs);
          const netMs = parseTimestampMs(launch.net);
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:#bf5af2">UPCOMING LAUNCH</div><div class="godseye-tooltip__title">${escapeHtml(launch.name)}</div><div class="godseye-tooltip__meta">${escapeHtml(launch.provider || "Unknown provider")} · ${escapeHtml(launch.location || "Unknown pad")}${netMs !== null ? ` · NET ${formatUtcExact(netMs)}` : ""}</div><div class="godseye-tooltip__meta godseye-tooltip__freshness">${escapeHtml(schedule.text)}</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "natural") {
          const naturalEvent = point as OsintNaturalEvent;
          const color = naturalEventColor(naturalEvent);
          const sourceLabel = naturalEvent.id.startsWith("gdacs-") ? "GDACS" : naturalEvent.id.startsWith("usgs-") ? "USGS" : naturalEvent.id.toLowerCase().startsWith("noaa-") ? "NOAA/NWS" : naturalEvent.id.toLowerCase().startsWith("firms-") ? "NASA FIRMS" : "NASA EONET";
          const freshness = classifyTimestamp({ timestamp: naturalEvent.occurredAt, nowMs: freshnessNowMs, policy: naturalEventFreshnessPolicy(naturalEvent.id), timeLabel: "event time" });
          const spatialAssessment = classifyNaturalEventSpatialPrecision(naturalEvent);
          const coordinateText = naturalEvent.coordinateNote ?? spatialAssessment.coordinateMeaning;
          return `<div class="godseye-tooltip"><div class="godseye-tooltip__eyebrow" style="color:${color}">${escapeHtml(naturalEvent.category.toUpperCase())}</div><div class="godseye-tooltip__title">${escapeHtml(naturalEvent.title)}</div><div class="godseye-tooltip__meta">${naturalEvent.magnitude ? `${naturalEvent.magnitude}${naturalEvent.magnitudeUnit || ""} · ` : ""}${sourceLabel}</div>${freshnessTooltipHtml(freshness, "event time")}<div class="godseye-tooltip__meta">${escapeHtml(spatialAssessment.label)} · ${escapeHtml(coordinateText)}</div><div class="godseye-tooltip__meta">Exact stored coordinate ${naturalEvent.lat.toFixed(5)}, ${naturalEvent.lng.toFixed(5)} · geometry ${escapeHtml(naturalEvent.geometryType ?? "not supplied")}</div><div class="godseye-tooltip__meta">Event time is occurrence/update time for a fixed environmental record; it is not feed retrieval time and older fixed events are not extrapolated.</div></div>`;
        }
        if ((point as GlobePointObject).objectKind === "internetOutage") {
          return internetOutageTooltip(point as InternetOutageMarker, freshnessNowMs);
        }
        if ((point as GlobePointObject).objectKind === "gdeltNews") {
          return gdeltNewsTooltip(point as GdeltNewsLocationMarker, freshnessNowMs);
        }
        if ((point as GlobePointObject).objectKind === "reliefweb") {
          return reliefwebTooltip(point as ReliefWebLocationMarker, freshnessNowMs);
        }
        if ((point as GlobePointObject).objectKind === "incidentCluster") {
          return incidentClusterTooltip(point as IncidentCluster, Boolean(playbackFrame));
        }
        const conflictEvent = point as ConflictEvent;
        const severity = SEVERITY_META[conflictEvent.severity];
        const corroboration = conflictEvent.incident && conflictEvent.incident.memberCount > 1
          ? `<div class="godseye-tooltip__meta">${conflictEvent.incident.memberCount} linked reports · ${conflictEvent.incident.independentFamilyCount} independent source ${conflictEvent.incident.independentFamilyCount === 1 ? "family" : "families"} · ${escapeHtml(conflictEvent.incident.confidence)}</div>`
          : "";
        const spatialAssessment = incidentSpatialAssessmentFor(conflictEvent);
        const verification = getIncidentEvidenceAssessment(conflictEvent);
        const occurrence = resolveIncidentOccurrenceWindow(conflictEvent);
        const unresolvedNow = unresolvedWindowIntersectsPlaybackFrame(conflictEvent, playbackFrame);
        const occurrenceLine = occurrence
          ? `<div class="godseye-tooltip__meta">Time window ${formatUtcExact(occurrence.start)} → ${formatUtcExact(occurrence.endExclusive)} end-exclusive · ${escapeHtml(occurrence.label)}${unresolvedNow ? " · current playback frame intersects this unresolved interval" : ""}</div>`
          : "";
        return `
          <div class="godseye-tooltip">
            <div class="godseye-tooltip__eyebrow" style="color:${severity.color}">${severity.label.toUpperCase()} / ${escapeHtml(normalizeCategory(conflictEvent.category)).toUpperCase()}</div>
            <div class="godseye-tooltip__title">${escapeHtml(conflictEvent.title)}</div>
            <div class="godseye-tooltip__meta">${escapeHtml(conflictEvent.country)} · ${escapeHtml(conflictEvent.conflict)} · ${formatRelativeTime(conflictEvent.occurredAt)}</div>
            <div class="godseye-tooltip__meta">${escapeHtml(incidentSpatialSummaryLine(spatialAssessment))}</div>
            <div class="godseye-tooltip__meta">verification ${escapeHtml(verification.state)} · evidence support ${verification.supportScore}/100 · ${escapeHtml(verification.reasons[0] ?? "reason unavailable")}</div>
            <div class="godseye-tooltip__meta">Stored coordinate ${conflictEvent.lat.toFixed(5)}, ${conflictEvent.lng.toFixed(5)} retained exactly · ${escapeHtml(spatialAssessment.sourceField ?? "no precision field")}: ${escapeHtml(spatialAssessment.sourceValueMeaning)}</div>
            ${occurrenceLine}
            ${corroboration}
          </div>
        `;
      }, [playbackFrame, freshnessNowMs]);
  // Selection callbacks receive the original source records, never the render-tagged copies:
  // parents store selections in workspace state, where a tagged copy would defeat viewport
  // preservation matching and leak rendering artifacts into inspection, permalink, and export flows.
  const handleIncidentClusterActivate = useCallback((cluster: IncidentCluster) => {
    const expansion = incidentClusterExpansionTarget(cluster.resolution);
    if (expansion && globeRef.current) {
      globeRef.current.pointOfView({ lat: cluster.lat, lng: cluster.lng, altitude: expansion.altitude }, transitionMs(860));
      return;
    }
    onIncidentClusterInspect(cluster);
  }, [onIncidentClusterInspect, transitionMs]);

  const handlePointObjectClick = useCallback((clicked: object) => {
        const kind = (clicked as GlobePointObject).objectKind;
        const source = untagGlobeObject(clicked);
        if (kind === "event") onEventSelect(source as ConflictEvent);
        if (kind === "incidentCluster") handleIncidentClusterActivate(source as IncidentCluster);
        if (kind === "aircraft") onAircraftSelect(source as MilitaryAircraft);
        if (kind === "civilAircraft") onCivilAircraftSelect(source as OsintAircraft);
        if (kind === "vessel") onVesselSelect(source as OsintVessel);
        if (kind === "reliefweb") onReliefWebSelect((source as ReliefWebLocationMarker).records[0]);
      }, [handleIncidentClusterActivate, onAircraftSelect, onCivilAircraftSelect, onEventSelect, onReliefWebSelect, onVesselSelect]);

  // Density heatmap updates independently of markers, paths, and transport layers.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "incidentDensity", registryLayerId: "incidentDensity", label: "Incident density heatmap", primitive: "heatmap" }, "heatmapsData", "heatmapsData");

    if (layers.density && events.length > 1) {
      globe
        .heatmapsData([{ points: events }])
        .heatmapPoints("points")
        .heatmapPointLat("lat")
        .heatmapPointLng("lng")
        .heatmapPointWeight((event) => {
          const conflictEvent = event as ConflictEvent;
          const unresolvedWeight = unresolvedWindowIntersectsPlaybackFrame(conflictEvent, playbackFrame) ? 0.58 : 1;
          const spatialWeight = INCIDENT_HEATMAP_SPATIAL_WEIGHTS[incidentSpatialAssessmentFor(conflictEvent).precisionClass];
          return (0.22 + conflictEvent.intensity * 1.12) * spatialWeight * unresolvedWeight;
        })
        .heatmapBandwidth(1.42)
        .heatmapColorSaturation(1.35)
        .heatmapBaseAltitude(GLOBE_RADIUS_ALTITUDE * 0.35)
        .heatmapTopAltitude(GLOBE_RADIUS_ALTITUDE * 1.4)
        .heatmapColorFn(() => (t: number) => {
          const alpha = Math.min(0.42, 0.04 + t * 0.38);
          if (t > 0.78) return `rgba(255,244,214,${alpha})`;
          if (t > 0.48) return `rgba(226,183,94,${alpha * 0.82})`;
          return `rgba(126,109,69,${alpha * 0.58})`;
        })
        .heatmapsTransitionDuration(transitionMs(450));
    } else {
      globe.heatmapsData([]);
    }

  }, [events, layers.density, playbackFrame, transitionMs, pointColor, visualMode, guardedGlobeForLayer]);

  // Country/admin-0 choropleth. The registry contract fixes altitude/side color so cap color is the
  // only data encoding. This uses the sole globe.gl polygons layer intentionally; when disabled the
  // data array is emptied rather than hiding geometry through transparent materials.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "countryChoropleth", registryLayerId: "countryChoropleth", label: "Country evidence choropleth", primitive: "polygons" }, "polygonsData", "polygonsData");
    if (!layers.countryChoropleth || !countryChoropleth) {
      globe.polygonsData([]);
      return;
    }
    const layer = layerRegistryEntry("countryChoropleth");
    globe
      .polygonsData(countryChoropleth.polygons)
      .polygonGeoJsonGeometry("geometry")
      .polygonAltitude(() => 0.0022)
      .polygonCapColor((polygon: object) => {
        const datum = polygon as typeof countryChoropleth.polygons[number];
        return datum.key === hoveredCountryKeyRef.current ? "rgba(255,255,255,0.26)" : datum.summary.capRgba;
      })
      .polygonSideColor(() => "rgba(0,0,0,0)")
      .polygonStrokeColor(() => "rgba(205,224,235,0.17)")
      .polygonCapCurvatureResolution(renderProfile.polygonCapCurvatureResolution)
      .polygonsTransitionDuration(reducedMotion || reducedEffects ? 0 : 320)
      .polygonLabel((polygon: object) => {
        const datum = polygon as typeof countryChoropleth.polygons[number];
        const body = escapeHtml(countryChoroplethTooltip(datum.summary, Boolean(playbackFrame))).replace(/\n/g, "<br/>");
        const note = escapeHtml(countryChoropleth.neutralityNotice);
        return `<div class="godseye-tooltip godseye-tooltip--wide"><div class="godseye-tooltip__eyebrow" style="color:#d5c164">COUNTRY EVIDENCE CHOROPLETH · ${escapeHtml(layer.label.toUpperCase())}</div><div class="godseye-tooltip__meta">${body}</div><div class="godseye-tooltip__meta" style="opacity:.72">${note}</div></div>`;
      })
      .onPolygonHover((polygon: object | null) => {
        const key = (polygon as typeof countryChoropleth.polygons[number] | null)?.key ?? null;
        if (hoveredCountryKeyRef.current !== key) {
          hoveredCountryKeyRef.current = key;
          // Reapply only the color accessor on actual feature-enter/feature-exit transitions; no
          // React rerender or polygonsData rebuild is needed for this interaction-only highlight.
          globe.polygonCapColor((candidate: object) => {
            const datum = candidate as typeof countryChoropleth.polygons[number];
            return datum.key === key ? "rgba(255,255,255,0.26)" : datum.summary.capRgba;
          });
        }
      })
      .onPolygonClick((polygon: object) => {
        const datum = polygon as typeof countryChoropleth.polygons[number];
        onCountryChoroplethInspect(datum.summary);
      });
  }, [layers.countryChoropleth, countryChoropleth, renderProfile.polygonCapCurvatureResolution, reducedMotion, reducedEffects, playbackFrame, onCountryChoroplethInspect, visualMode, guardedGlobeForLayer]);

  // Borders and vector projections use adaptive resolution without cross-layer playback churn.
  //
  // Path-layer organization assessment: globe.gl exposes exactly one paths layer per instance, so
  // country borders, transport track projections, GPS interference cells, and outage reticles share
  // a single digest domain — splitting them into independently updated layers is not possible
  // without abandoning the supported layer API. Worse, the three-globe paths implementation
  // re-interpolates every retained path on every digest (its interpolation key is always forced
  // from 0 to 1, so there is no unchanged fast path). The mitigations applied here within those
  // constraints are: (1) every path object is identity-stable across unrelated recomputation —
  // memoized border geometry, weak-cached track/reticle wrappers — and (2) the digest is skipped
  // entirely when the applied array is element-identical, so camera density recomputation that
  // does not change path membership costs zero geometry work.
  const pathsAppliedRef = useRef<{ globe: GlobeInstance; paths: BorderPath[]; resolution: number; transition: number; freshnessEpoch: number; gpsRetention: RetentionKind | null; internetOutageRetention: RetentionKind | null } | null>(null);
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "sharedPaths", registryLayerId: null, label: "Shared paths primitive batch", primitive: "paths", sharedFailureDomain: true }, "pathsData", "pathsData");

    const freshnessEpoch = Number.isFinite(freshnessNowMs) ? Math.floor(freshnessNowMs / 900_000) : 0;
    const activePaths = [
      ...(layers.borders ? borderPaths : []),
      ...(layers.aircraft ? aircraftTracks : []),
      ...(layers.civilAviation ? civilAircraftTracks : []),
      ...(layers.maritime ? vesselTracks : []),
      ...(layers.gpsInterference ? gpsInterferencePaths : []),
      ...(layers.internetOutages ? internetOutagePaths : []),
      ...incidentUncertaintyPaths,
      ...(layers.gdeltGeoNews ? gdeltReferencePaths : []),
      ...(layers.reliefwebHumanitarian ? reliefwebReferencePaths : []),
      ...(layers.environmental ? naturalCautionPaths : []),
    ];
    const resolution = renderProfile.pathResolution;
    const transition = transitionMs(300);
    const last = pathsAppliedRef.current;
    if (
      last
      && last.globe === globe
      && last.resolution === resolution
      && last.transition === transition
      && last.freshnessEpoch === freshnessEpoch
      && last.gpsRetention === gpsRetention
      && last.internetOutageRetention === internetOutageRetention
      && last.paths.length === activePaths.length
      && last.paths.every((path, index) => path === activePaths[index])
    ) {
      return;
    }
    pathsAppliedRef.current = { globe, paths: activePaths, resolution, transition, freshnessEpoch, gpsRetention, internetOutageRetention };

    if (activePaths.length > 0) {
      globe
        .pathsData(activePaths)
        .pathPoints("points")
        .pathPointLat((point) => (point as [number, number, number])[0])
        .pathPointLng((point) => (point as [number, number, number])[1])
        .pathPointAlt((point) => (point as [number, number, number])[2])
        .pathLabel((path: object) => {
          const border = path as BorderPath;
          if (border.gpsCell) return gpsInterferenceTooltip(border.gpsCell, freshnessNowRef.current);
          if (border.outageMarker) return internetOutageTooltip(border.outageMarker, freshnessNowRef.current);
          return border.tooltip ?? "";
        })
        .pathColor((path: object) => {
          const border = path as BorderPath;
          if (border.kind === "gps") {
            const baseHex = border.intensity > 0.1 ? "#CC79A7" : border.intensity > 0.04 ? "#E69F00" : "#F0E442";
            const baseAlpha = border.intensity > 0.1 ? 0.5 : border.intensity > 0.04 ? 0.36 : 0.24;
            const assessment = classifyTimestamp({ timestamp: border.gpsCell?.observedAt ?? null, nowMs: freshnessNowRef.current, policy: DOMAIN_FRESHNESS_POLICIES["gps-interference"], timeLabel: "daily interference-grid date" });
            return colorWithFreshness(baseHex, assessment.state, baseAlpha, gpsRetention);
          }
          if (border.kind === "internetOutage") {
            const newest = markerNewestTimestamp(border.outageMarker?.events.flatMap((event) => [event.until, event.from]) ?? []);
            const assessment = classifyTimestamp({ timestamp: newest, nowMs: freshnessNowRef.current, policy: DOMAIN_FRESHNESS_POLICIES["connectivity-outage"], timeLabel: "outage-window end" });
            return colorWithFreshness("#75bdd1", assessment.state, 0.42, internetOutageRetention);
          }
          if (border.kind === "incidentUncertainty") {
            if (border.incidentSpatialAssessment?.geometryTreatment === "solid-uncertainty-ring") return "rgba(240,195,109,0.54)";
            if (border.incidentSpatialAssessment?.geometryTreatment === "reference-reticle") return "rgba(240,195,109,0.44)";
            return border.incidentSpatialAssessment?.precisionClass === "unknown" ? "rgba(216,199,127,0.34)" : "rgba(240,195,109,0.38)";
          }
          if (border.kind === "gdeltReference") return "rgba(109,122,145,0.42)";
          if (border.kind === "reliefwebReference") return "rgba(125,216,208,0.38)";
          if (border.kind === "naturalCaution") return "rgba(226,183,94,0.34)";
          if (border.kind === "naturalReference") return "rgba(0,158,115,0.3)";
          if (border.kind === "aircraft") return ["rgba(184,194,154,0)", border.trackColor ? `${border.trackColor}57` : "rgba(184,194,154,0.34)"];
          return border.intensity > 0.08
            ? `rgba(255,96,110,${0.13 + border.intensity * 0.18})`
            : "rgba(148,210,255,0.105)";
        })
        .pathStroke((path: object) => (path as BorderPath).kind === "aircraft" ? 0.28 : (path as BorderPath).kind === "gps" ? 0.34 : (path as BorderPath).kind === "internetOutage" ? 0.24 : (path as BorderPath).kind === "incidentUncertainty" ? 0.2 : (path as BorderPath).kind === "gdeltReference" || (path as BorderPath).kind === "reliefwebReference" || (path as BorderPath).kind === "naturalCaution" || (path as BorderPath).kind === "naturalReference" ? 0.18 : 0.15)
        .pathResolution(renderProfile.pathResolution)
        .pathTransitionDuration(transitionMs(300));
    } else {
      globe.pathsData([]);
    }

  }, [layers.borders, layers.aircraft, layers.civilAviation, layers.maritime, layers.gpsInterference, layers.internetOutages, layers.gdeltGeoNews, layers.reliefwebHumanitarian, layers.environmental, borderPaths, aircraftTracks, civilAircraftTracks, vesselTracks, gpsInterferencePaths, internetOutagePaths, incidentUncertaintyPaths, gdeltReferencePaths, reliefwebReferencePaths, naturalCautionPaths, renderProfile.pathResolution, transitionMs, visualMode, freshnessNowMs, gpsRetention, internetOutageRetention, guardedGlobeForLayer]);

  // Alert rings are independently capped and can be slowed or made static by the frame budget.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "attentionRings", registryLayerId: "attentionRings", label: "Incident attention rings", primitive: "rings" }, "ringsData", "ringsData");

    if (layers.beacons) {
      globe
        .ringsData(ringBeaconEvents)
        .ringLat("lat")
        .ringLng("lng")
        .ringAltitude(0.006)
        .ringColor((event: object) => {
          const conflictEvent = event as ConflictEvent;
          const color = SEVERITY_META[conflictEvent.severity].color;
          return (t: number) => {
            const alpha = Math.sqrt(1 - t) * (selectedEvent?.id === conflictEvent.id ? 0.94 : 0.58);
            const hex = color.replace("#", "");
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            return `rgba(${r},${g},${b},${alpha})`;
          };
        })
        .ringMaxRadius((event) => {
          const conflictEvent = event as ConflictEvent;
          if (selectedEvent?.id === conflictEvent.id) return 7.2;
          return 1.55 + conflictEvent.intensity * 3.15;
        })
        .ringPropagationSpeed((event) => 0.7 + (event as ConflictEvent).intensity * 1.15)
        .ringRepeatPeriod((event) => {
          if (reducedMotion || reducedEffects || renderProfile.ringAnimation === "static") return -1;
          const base = selectedEvent?.id === (event as ConflictEvent).id ? 950 : 1750 + (1 - (event as ConflictEvent).intensity) * 1200;
          return renderProfile.ringAnimation === "slow" ? base * 2.4 : base;
        })
        .ringResolution(renderProfile.ringResolution);
    } else {
      globe.ringsData([]);
    }

  }, [layers.beacons, ringBeaconEvents, selectedEvent, reducedMotion, reducedEffects, renderProfile.ringAnimation, renderProfile.ringResolution, visualMode, guardedGlobeForLayer]);

  // Signal arcs update independently of point and ring layers.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "signalArcs", registryLayerId: "signalArcs", label: "Temporal incident-sequence arcs", primitive: "arcs" }, "arcsData", "arcsData");

    if (layers.signals) {
      globe
        .arcsData(signalArcs)
        .arcStartLat("startLat")
        .arcStartLng("startLng")
        .arcEndLat("endLat")
        .arcEndLng("endLng")
        .arcColor((arc: object) => {
          const signal = arc as SignalArc;
          const color = SEVERITY_META[signal.severity].color;
          return ["rgba(214,168,79,0.018)", color];
        })
        .arcLabel((arc: object) => (arc as SignalArc).tooltip)
        .arcAltitude((arc) => (arc as SignalArc).altitude)
        .arcStroke(0.24)
        .arcCurveResolution(renderProfile.arcCurveResolution)
        .arcCircularResolution(renderProfile.arcCircularResolution)
        .arcDashLength(0.36)
        .arcDashGap(0.72)
        .arcDashInitialGap((arc) => {
          const id = (arc as SignalArc).id;
          let hash = 0;
          for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
          return (hash % 1000) / 1000;
        })
        .arcDashAnimateTime(reducedMotion || reducedEffects || !renderProfile.animateArcs ? 0 : 2400)
        .arcsTransitionDuration(transitionMs(400));
    } else {
      globe.arcsData([]);
    }

  }, [layers.signals, signalArcs, renderProfile.arcCurveResolution, renderProfile.arcCircularResolution, renderProfile.animateArcs, reducedMotion, reducedEffects, transitionMs, visualMode, guardedGlobeForLayer]);

  // Theater label density selection is hoisted out of the layer effect so omission accounting
  // describes exactly the same records the layer renders.
  const theaterLabelSelection = useMemo(() => {
    const orderedTheaters = selectedTheater
      ? [selectedTheater, ...theaters.filter((theater) => theater.slug !== selectedTheater.slug)]
      : theaters;
    const labelTheaters: ConflictTheater[] = [];
    for (const theater of orderedTheaters) {
      const maxLabels = renderProfile.caps.theaterLabels;
      if (labelTheaters.length >= maxLabels) break;
      const isolated = labelTheaters.every((existing) => {
        const avgLat = ((existing.lat + theater.lat) / 2) * Math.PI / 180;
        const dLat = existing.lat - theater.lat;
        const dLng = (existing.lng - theater.lng) * Math.cos(avgLat);
        const minimumSeparation = detailLevel === 2 ? 4.2 : detailLevel === 1 ? 7.2 : 11.5;
        return Math.sqrt(dLat * dLat + dLng * dLng) >= minimumSeparation;
      });
      if (isolated || theater.slug === selectedTheater?.slug) labelTheaters.push(theater);
    }
    return { total: theaters.length, labelTheaters };
  }, [theaters, selectedTheater, detailLevel, renderProfile.caps.theaterLabels]);

  // Theater labels are density capped independently of incident points.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "theaterLabels", registryLayerId: "theaterLabels", label: "Theater labels", primitive: "labels" }, "labelsData", "labelsData");

    if (layers.theaterLabels) {
      globe
        .labelsData(theaterLabelSelection.labelTheaters)
        .labelLat("lat")
        .labelLng("lng")
        .labelText((theater) => normalizeTheaterName((theater as ConflictTheater).name))
        .labelColor((theater) => selectedTheater?.slug === (theater as ConflictTheater).slug ? "#ffffff" : "#8ed8ff")
        .labelAltitude(0.022)
        .labelSize((theater) => selectedTheater?.slug === (theater as ConflictTheater).slug ? 1.28 : 0.92)
        .labelResolution(renderProfile.labelResolution)
        .labelIncludeDot(true)
        .labelDotRadius((theater) => selectedTheater?.slug === (theater as ConflictTheater).slug ? 0.34 : 0.2)
        .labelDotOrientation("top")
        .labelsTransitionDuration(transitionMs(350))
        .onLabelClick((label) => {
          const theater = label as ConflictTheater;
          onTheaterSelect(theater);
        });
    } else {
      globe.labelsData([]);
    }

  }, [layers.theaterLabels, theaterLabelSelection, selectedTheater, renderProfile.labelResolution, transitionMs, onTheaterSelect, visualMode, guardedGlobeForLayer]);

  // Incident and auxiliary point meshes remain individually inspectable. Satellites are deliberately
  // absent here: they re-propagate on the orbital cadence, and keeping them in this layer would force
  // every incident cylinder through a digest cycle each tick. They render in the particle layer
  // instead, where a position refresh is one small buffer rebake rather than mesh churn.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "sharedPoints", registryLayerId: null, label: "Shared inspectable points primitive batch", primitive: "points", sharedFailureDomain: true }, "pointsData", "pointsData");

    globe
      .pointsData([
        ...interactiveIncidentGlyphs.map((glyph) => glyph.glyphKind === "cluster" ? tagGlobeObject(glyph.cluster, "incidentCluster") : tagGlobeObject(glyph.event, "event")),
        ...(layers.orbitalAssets ? launchSelection.selected.map((launch) => tagGlobeObject(launch, "launch")) : []),
        ...(layers.environmental ? naturalSelection.selected.map((event) => tagGlobeObject(event, "natural")) : []),
        ...(layers.internetOutages ? internetOutageSelection.selected.map((marker) => tagGlobeObject(marker, "internetOutage")) : []),
        ...(layers.gdeltGeoNews ? gdeltNewsSelection.selected.map((marker) => tagGlobeObject(marker, "gdeltNews")) : []),
        ...(layers.reliefwebHumanitarian ? reliefwebSelection.selected.map((marker) => tagGlobeObject(marker, "reliefweb")) : []),
      ] as GlobePointObject[])
      .pointLat("lat")
      .pointLng("lng")
      .pointAltitude((point) => globeObjectAltitude(point as GlobePointObject))
      .pointColor((point: object) => {
        const object = point as GlobePointObject;
        if (object.objectKind === "launch") {
          const schedule = assessLaunchSchedule(object.net, freshnessNowMs);
          const state: FreshnessState = schedule.phase === "scheduled"
            ? "fresh"
            : schedule.phase === "net-passed"
              ? classifyTimestamp({ timestamp: object.net, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["space-launch"], timeLabel: "NET schedule" }).state
              : schedule.phase === "invalid" ? "invalid" : "unknown";
          return colorWithFreshness("#bf5af2", state, 0.95, orbitalRetention);
        }
        if (object.objectKind === "internetOutage") {
          const newest = markerNewestTimestamp(object.events.flatMap((event) => [event.until, event.from]));
          const assessment = classifyTimestamp({ timestamp: newest, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["connectivity-outage"], timeLabel: "outage-window end" });
          return colorWithFreshness(object.entityType === "country" ? "#75bdd1" : "#548498", assessment.state, 0.95, internetOutageRetention);
        }
        if (object.objectKind === "gdeltNews") {
          const newest = markerNewestTimestamp(object.mentions.flatMap((mention) => [mention.seenAt, mention.slotTime]));
          const assessment = classifyTimestamp({ timestamp: newest, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["media-attention"], timeLabel: "media observation" });
          return colorWithFreshness(GDELT_NEWS_PRECISION_RANK[object.coordinatePrecision] === 2 ? "#9fb0c9" : "#6d7a91", assessment.state, 0.95, gdeltRetention);
        }
        if (object.objectKind === "reliefweb") {
          const newest = markerNewestTimestamp(object.records.flatMap((record) => [record.publisherTimestamp, record.dates?.changed, record.dates?.created, record.dates?.original]));
          const assessment = classifyTimestamp({ timestamp: newest, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["humanitarian-context"], timeLabel: "report metadata time" });
          return colorWithFreshness(RELIEFWEB_KIND_COLOR[object.dominantKind], assessment.state, 0.95, reliefwebRetention);
        }
        if (object.objectKind === "natural") {
          const assessment = classifyTimestamp({ timestamp: object.occurredAt, nowMs: freshnessNowMs, policy: naturalEventFreshnessPolicy(object.id), timeLabel: "event time" });
          return colorWithFreshness(naturalEventColor(object), assessment.state, 0.95, environmentalRetention);
        }
        if (object.objectKind === "incidentCluster") return SEVERITY_META[object.maxSeverity].color;
        return pointColor(object as ConflictEvent);
      })
      .pointRadius((point) => (point as GlobePointObject).objectKind === "incidentCluster" ? incidentClusterRadius((point as IncidentCluster).count) : (point as GlobePointObject).objectKind === "launch" ? 0.074 : (point as GlobePointObject).objectKind === "internetOutage" ? ((point as InternetOutageMarker).entityType === "country" ? 0.066 : 0.047) : (point as GlobePointObject).objectKind === "gdeltNews" ? Math.min(0.074, 0.032 + Math.log1p((point as GdeltNewsLocationMarker).articles.length) * 0.014) : (point as GlobePointObject).objectKind === "reliefweb" ? Math.min(0.082, 0.038 + Math.log1p((point as ReliefWebLocationMarker).records.length) * 0.016) : (point as GlobePointObject).objectKind === "natural" ? 0.062 : incidentPointRadius(point as ConflictEvent))
      .pointResolution(renderProfile.pointResolution)
      .pointsMerge(false)
      .pointsTransitionDuration(transitionMs(320))
      .pointLabel((point) => globeObjectTooltip(point as GlobePointObject))
      .onPointClick(handlePointObjectClick);

  }, [interactiveIncidentGlyphs, layers.orbitalAssets, layers.environmental, layers.internetOutages, layers.gdeltGeoNews, layers.reliefwebHumanitarian, launchSelection, naturalSelection, internetOutageSelection, gdeltNewsSelection, reliefwebSelection, selectedEvent, playbackFrame, detailLevel, renderProfile.pointResolution, transitionMs, pointColor, globeObjectTooltip, handlePointObjectClick, visualMode, freshnessNowMs, orbitalRetention, internetOutageRetention, gdeltRetention, reliefwebRetention, environmentalRetention, guardedGlobeForLayer]);

  // Particle groups are memoized per source selection: globe.gl digests the particles layer by
  // group-object identity, so the transport groups below survive every orbital propagation tick
  // untouched while only the satellite group is rebuilt. One THREE.Points buffer per visual class.
  const militaryParticleGroups = useMemo(() => {
    if (!layers.aircraft) return [];
    const entries: BatchedParticleEntry<GlobePointObject>[] = militarySelection.selected.map((item) => {
      const assessment = militaryTransport.byRecord.get(item)?.assessment ?? classifyTimestamp({ timestamp: item.lastContact ?? null, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["military-aviation"], timeLabel: "position contact" });
      return {
        item: tagGlobeObject(item, "aircraft"),
        kind: "aircraft",
        color: colorWithFreshness(classifyAircraftRole(item.aircraftType).color, assessment.state, 1, militaryRetention),
        size: particleSizeForPointRadius(0.052),
      };
    });
    return createBatchedParticleGroups(entries);
  }, [layers.aircraft, militarySelection, militaryTransport, freshnessNowMs, militaryRetention]);
  const civilParticleGroups = useMemo(() => {
    if (!layers.civilAviation) return [];
    const entries: BatchedParticleEntry<GlobePointObject>[] = civilAircraftSelection.selected.map((item) => {
      const assessment = civilTransport.byRecord.get(item)?.assessment ?? classifyTimestamp({ timestamp: item.lastContact, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["civil-aviation"], timeLabel: "position contact" });
      return {
        item: tagGlobeObject(item, "civilAircraft"),
        kind: "civilAircraft",
        color: colorWithFreshness(item.operatorClass.includes("cargo") ? "#f0a84f" : "#9fb7a8", assessment.state, 1, civilRetention),
        size: particleSizeForPointRadius(0.035),
      };
    });
    return createBatchedParticleGroups(entries);
  }, [layers.civilAviation, civilAircraftSelection, civilTransport, freshnessNowMs, civilRetention]);
  const vesselParticleGroups = useMemo(() => {
    if (!layers.maritime) return [];
    const entries: BatchedParticleEntry<GlobePointObject>[] = vesselSelection.selected.map((item) => {
      const assessment = vesselTransport.byRecord.get(item)?.assessment ?? classifyTimestamp({ timestamp: item.timestamp, nowMs: freshnessNowMs, policy: DOMAIN_FRESHNESS_POLICIES["ais-vessel"], timeLabel: "AIS position report" });
      return {
        item: tagGlobeObject(item, "vessel"),
        kind: "vessel",
        color: colorWithFreshness(item.vesselClass === "Tanker" ? "#d59b6a" : item.vesselClass === "Cargo" ? "#7da6a1" : "#8f9b7d", assessment.state, 1, vesselRetention),
        size: particleSizeForPointRadius(0.038),
      };
    });
    return createBatchedParticleGroups(entries);
  }, [layers.maritime, vesselSelection, vesselTransport, freshnessNowMs, vesselRetention]);
  const satelliteParticleGroups = useMemo(() => {
    if (!layers.orbitalAssets) return [];
    const entries: BatchedParticleEntry<GlobePointObject>[] = satelliteSelection.selected.map((item) => {
      const tle = assessTleFreshness(item.epoch ?? item.line1, freshnessNowMs);
      return {
        item: tagGlobeObject(item, "satellite"),
        kind: "satellite",
        color: colorWithFreshness("#d8c77f", tle.assessment.state, 1, orbitalRetention),
        size: particleSizeForPointRadius(0.046),
      };
    });
    return createBatchedParticleGroups(entries);
  }, [layers.orbitalAssets, satelliteSelection, freshnessNowMs, orbitalRetention]);
  const particleGroups = useMemo(() => [
    ...militaryParticleGroups,
    ...civilParticleGroups,
    ...vesselParticleGroups,
    ...satelliteParticleGroups,
  ], [militaryParticleGroups, civilParticleGroups, vesselParticleGroups, satelliteParticleGroups]);
  const particleTexture = useCallback((color: string) => {
    const cached = particleTexturesRef.current.get(color);
    if (cached) return cached;
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) { context.fillStyle = color; context.beginPath(); context.arc(32, 32, 25, 0, Math.PI * 2); context.fill(); }
    const texture = new CanvasTexture(canvas);
    particleTexturesRef.current.set(color, texture);
    return texture;
  }, []);

  // Batched transport and orbital contacts: one THREE.Points buffer per visual class while
  // retaining indexed per-contact clicks. No cleanup clears the data on re-runs; the digest
  // already removes stale groups, and the layer dies with the globe instance on remount.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "sharedParticles", registryLayerId: null, label: "Shared transport/orbital particles primitive batch", primitive: "particles", sharedFailureDomain: true }, "particlesData", "particlesData");
    globe
      .particlesData(particleGroups)
      .particlesList((group) => group as GlobePointObject[])
      .particleLat("lat")
      .particleLng("lng")
      .particleAltitude((point) => globeObjectAltitude(point as GlobePointObject))
      .particlesSize((group) => (group as { particleSize: number }).particleSize)
      .particlesSizeAttenuation(true)
      .particlesTexture((group) => particleTexture((group as { particleColor: string }).particleColor))
      .particleLabel((point) => globeObjectTooltip(point as GlobePointObject))
      .onParticleClick(handlePointObjectClick);
  }, [particleGroups, particleTexture, globeObjectTooltip, handlePointObjectClick, visualMode, guardedGlobeForLayer]);

  // HTML alert beacons update only when beacon state or selection changes.
  useEffect(() => {
    const globeInstance = globeRef.current;
    if (!globeInstance) return;
    const globe = guardedGlobeForLayer(globeInstance, { layerId: "htmlIncidentBadges", registryLayerId: "htmlIncidentBadges", label: "HTML exact counts and alert badges", primitive: "html" }, "htmlElementsData", "htmlElementsData");

    const htmlObjects: GlobeHtmlObject[] = [
      ...(layers.beacons ? htmlAlertEvents.map((event) => ({ htmlKind: "alert" as const, event })) : []),
      // Exact count labels are attached only to actually rendered cluster glyphs; culled or
      // non-cluster singleton incidents never acquire a supplementary count.
      ...renderedIncidentClusters.map((cluster) => ({ htmlKind: "cluster" as const, cluster })),
    ];
    if (htmlObjects.length > 0) {
      globe
        .htmlElementsData(htmlObjects)
        .htmlLat((entry) => (entry as GlobeHtmlObject).htmlKind === "cluster" ? (entry as { cluster: IncidentCluster }).cluster.lat : (entry as { event: ConflictEvent }).event.lat)
        .htmlLng((entry) => (entry as GlobeHtmlObject).htmlKind === "cluster" ? (entry as { cluster: IncidentCluster }).cluster.lng : (entry as { event: ConflictEvent }).event.lng)
        .htmlAltitude((entry) => (entry as GlobeHtmlObject).htmlKind === "cluster" ? 0.038 : 0.026)
        .htmlElement((entry) => {
          const object = entry as GlobeHtmlObject;
          if (object.htmlKind === "cluster") {
            const cluster = object.cluster;
            const button = document.createElement("button");
            button.type = "button";
            button.className = `godseye-cluster-count godseye-cluster-count--${cluster.maxSeverity}${selectedPopulationEvent && cluster.memberIds.includes(selectedPopulationEvent.id) ? " godseye-cluster-count--selected" : ""}`;
            button.textContent = cluster.count.toLocaleString("en-US");
            button.setAttribute("aria-label", `incident cluster exact count ${cluster.count}. Click to ${cluster.resolution < 5 ? "zoom one H3 resolution finer" : "inspect all members"}.`);
            button.title = incidentClusterTooltip(cluster, Boolean(playbackFrame)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            button.addEventListener("click", (domEvent) => {
              domEvent.stopPropagation();
              handleIncidentClusterActivate(cluster);
            });
            return button;
          }
          const conflictEvent = object.event;
          const button = document.createElement("button");
          button.type = "button";
          button.className = `godseye-alert-marker godseye-alert-marker--${conflictEvent.severity}${selectedEvent?.id === conflictEvent.id ? " godseye-alert-marker--selected" : ""}`;
          button.setAttribute("aria-label", `${conflictEvent.severity} alert: ${conflictEvent.title}`);
          const core = document.createElement("span");
          core.className = "godseye-alert-marker__core";
          const pulse = document.createElement("span");
          pulse.className = "godseye-alert-marker__pulse";
          button.appendChild(pulse);
          button.appendChild(core);
          button.addEventListener("click", (domEvent) => {
            domEvent.stopPropagation();
            onEventSelect(conflictEvent);
          });
          return button;
        })
        .htmlTransitionDuration(transitionMs(300));
    } else {
      globe.htmlElementsData([]);
    }
  }, [layers.beacons, htmlAlertEvents, renderedIncidentClusters, selectedPopulationEvent, playbackFrame, selectedEvent, transitionMs, onEventSelect, handleIncidentClusterActivate, visualMode, guardedGlobeForLayer]);

  const preparationLayerErrors = useMemo(() => {
    const errors: GodEyeLayerErrorState[] = [];
    const add = (
      preparation: { error: unknown | null },
      input: Omit<LayerErrorInput, "error" | "stage" | "deactivated" | "recovery">,
    ) => {
      if (preparation.error === null) return;
      errors.push(createLayerErrorState({
        ...input,
        stage: "data-preparation",
        error: preparation.error,
        deactivated: true,
      }));
    };
    add(borderPathsPreparation, { layerId: "countryBorders", registryLayerId: "countryBorders", label: "Reference country borders", primitive: "paths" });
    add(incidentClusterPreparation, { layerId: "incidents", registryLayerId: "incidentPoints", label: "Incident aggregation model", primitive: "points" });
    add(incidentGlyphPreparation, { layerId: "incidents", registryLayerId: "incidentPoints", label: "Incident glyph frame", primitive: "points" });
    add(incidentUncertaintyPreparation, { layerId: "incidentUncertainty", registryLayerId: "incidentUncertainty", label: "Incident spatial uncertainty geometry", primitive: "paths" });
    add(militaryTransportPreparation, { layerId: "militaryAircraft", registryLayerId: "transportContacts", label: "Military aviation freshness/position preparation", primitive: "particles" });
    add(civilTransportPreparation, { layerId: "civilAircraft", registryLayerId: "transportContacts", label: "Civil aviation freshness/position preparation", primitive: "particles" });
    add(vesselTransportPreparation, { layerId: "vessels", registryLayerId: "transportContacts", label: "Maritime freshness/position preparation", primitive: "particles" });
    add(gpsInterferencePreparation, { layerId: "gpsInterference", registryLayerId: "measurementReferences", label: "GPS interference geometry preparation", primitive: "paths" });
    add(internetOutagePreparation, { layerId: "internetOutages", registryLayerId: "measurementReferences", label: "Internet outage marker preparation", primitive: "points" });
    add(gdeltNewsPreparation, { layerId: "gdeltGeoNews", registryLayerId: "measurementReferences", label: "GDELT geographic marker preparation", primitive: "points" });
    add(reliefwebPreparation, { layerId: "reliefwebHumanitarian", registryLayerId: "measurementReferences", label: "ReliefWeb marker preparation", primitive: "points" });
    add(signalArcPreparation, { layerId: "signalArcs", registryLayerId: "signalArcs", label: "Temporal incident-sequence arc preparation", primitive: "arcs" });
    return errors;
  }, [
    borderPathsPreparation,
    incidentClusterPreparation,
    incidentGlyphPreparation,
    incidentUncertaintyPreparation,
    militaryTransportPreparation,
    civilTransportPreparation,
    vesselTransportPreparation,
    gpsInterferencePreparation,
    internetOutagePreparation,
    gdeltNewsPreparation,
    reliefwebPreparation,
    signalArcPreparation,
  ]);
  const layerErrors = useMemo(
    () => mergeLayerErrorCollections(externalLayerErrors, preparationLayerErrors, applicationLayerErrors),
    [externalLayerErrors, preparationLayerErrors, applicationLayerErrors],
  );
  const layerErrorIsolation = useMemo(() => summarizeLayerErrorIsolation(layerErrors), [layerErrors]);

  // Publish exact adaptive-render accounting outside React playback state; rendering caps never alter export/filter state.
  useEffect(() => {
    if (!onRenderStatus) return;
    // Accounts describe the adaptive pipeline per layer; the layer-enabled flag separates
    // operator toggles from adaptive culling so summaries never claim off-screen objects.
    const errorFor = (...layerIds: string[]) => layerErrors.find((error) => layerIds.includes(error.layerId)) ?? null;
    const accounts = {
      incidents: accountWithLayerIsolation(incidentRenderLedger, true, errorFor("incidents", "sharedPoints")),
      incidentUncertainty: accountWithLayerIsolation(incidentUncertaintySelection.account, true, errorFor("incidentUncertainty", "sharedPaths")),
      countryChoropleth: accountWithLayerIsolation({
        total: countryChoropleth?.totals.boundaryFeatureCount ?? 0,
        rendered: layers.countryChoropleth && countryChoropleth ? countryChoropleth.totals.validBoundaryFeatureCount : 0,
        omitted: Math.max(0, (countryChoropleth?.totals.boundaryFeatureCount ?? 0) - (layers.countryChoropleth && countryChoropleth ? countryChoropleth.totals.validBoundaryFeatureCount : 0)),
        cap: countryChoropleth?.totals.boundaryFeatureCount ?? 0,
      }, layers.countryChoropleth, errorFor("countryChoropleth")),
      militaryAircraft: accountWithLayerIsolation(transportRenderAccount(militarySelection, militaryAircraft.length, militaryTransport.entries), layers.aircraft, errorFor("militaryAircraft", "sharedParticles")),
      civilAircraft: accountWithLayerIsolation(transportRenderAccount(civilAircraftSelection, aircraft.length, civilTransport.entries), layers.civilAviation, errorFor("civilAircraft", "sharedParticles")),
      vessels: accountWithLayerIsolation(transportRenderAccount(vesselSelection, vessels.length, vesselTransport.entries), layers.maritime, errorFor("vessels", "sharedParticles")),
      satellites: accountWithLayerIsolation({
        ...accountFromSelection(satelliteSelection),
        total: satellites.length,
        omitted: Math.max(0, satellites.length - satelliteSelection.sourceRendered),
        integrityDropped: satelliteIntegrityDropped,
      }, layers.orbitalAssets, errorFor("sharedParticles")),
      launches: accountWithLayerIsolation(accountFromSelection(launchSelection), layers.orbitalAssets, errorFor("sharedPoints")),
      naturalEvents: accountWithLayerIsolation(accountFromSelection(naturalSelection), layers.environmental, errorFor("sharedPoints")),
      gpsInterference: accountWithLayerIsolation(accountFromSelection(gpsSelection), layers.gpsInterference, errorFor("gpsInterference", "sharedPaths")),
      internetOutages: accountWithLayerIsolation(accountFromSelection(internetOutageSelection), layers.internetOutages, errorFor("internetOutages", "sharedPaths", "sharedPoints")),
      gdeltGeoNews: accountWithLayerIsolation(accountFromSelection(gdeltNewsSelection), layers.gdeltGeoNews, errorFor("gdeltGeoNews", "sharedPaths", "sharedPoints")),
      reliefwebHumanitarian: accountWithLayerIsolation(accountFromSelection(reliefwebSelection), layers.reliefwebHumanitarian, errorFor("reliefwebHumanitarian", "sharedPaths", "sharedPoints")),
      ringBeacons: accountWithLayerIsolation(accountForCappedLayer(ringBeaconCandidates.length, ringBeaconEvents.length, renderProfile.caps.ringBeacons), layers.beacons, errorFor("attentionRings")),
      htmlAlertMarkers: accountWithLayerIsolation(accountForCappedLayer(alertCandidates.length, htmlAlertEvents.length, renderProfile.caps.htmlAlertMarkers), layers.beacons, errorFor("htmlIncidentBadges")),
      theaterLabels: accountWithLayerIsolation(accountForCappedLayer(theaterLabelSelection.total, theaterLabelSelection.labelTheaters.length, renderProfile.caps.theaterLabels), layers.theaterLabels, errorFor("theaterLabels")),
      signalArcs: accountWithLayerIsolation(accountForCappedLayer(signalArcSelection.candidateCount, signalArcs.length, renderProfile.caps.signalArcs), layers.signals, errorFor("signalArcs")),
    };
    const totals = summarizeRenderAccounts(accounts);
    const frame = frameBudgetRef.current?.snapshot();
    onRenderStatus({
      qualityTier,
      runtimeQualityTier,
      detailLevel,
      detailLabel: renderDetailLabel(detailLevel),
      reducedEffects,
      pixelRatio: resolveAdaptivePixelRatio(window.devicePixelRatio || 1, viewFocus.altitude, qualityTier),
      frameP80Ms: frame?.p80Ms ?? null,
      frameWindows: frame?.windowsCompleted ?? frameWindowsCompleted,
      adaptationLabel: reducedEffects ? "reduced effects operator override" : runtimeQualityTier !== deviceQualityTier ? "frame-budget adapted" : `${qualityTier} adaptive detail`,
      batchingLabel: "transport contacts and orbital assets batched as GPU point sprites; dense incidents use deterministic H3 count glyphs before adaptive culling",
      accounts,
      ...totals,
      performance: performanceTelemetryRef.current,
      layerErrors,
      layerErrorSummary: layerErrorIsolation,
    });
  }, [onRenderStatus, incidentRenderLedger, incidentUncertaintySelection, militarySelection, civilAircraftSelection, vesselSelection, satelliteSelection, launchSelection, naturalSelection, gpsSelection, internetOutageSelection, gdeltNewsSelection, reliefwebSelection, militaryTransport.entries, civilTransport.entries, vesselTransport.entries, militaryAircraft.length, aircraft.length, vessels.length, satellites.length, satelliteIntegrityDropped, ringBeaconCandidates.length, ringBeaconEvents.length, renderProfile.caps.ringBeacons, renderProfile.caps.htmlAlertMarkers, renderProfile.caps.theaterLabels, renderProfile.caps.signalArcs, alertCandidates.length, htmlAlertEvents.length, theaterLabelSelection, signalArcSelection.candidateCount, signalArcs.length, layers.aircraft, layers.civilAviation, layers.maritime, layers.orbitalAssets, layers.environmental, layers.gpsInterference, layers.internetOutages, layers.gdeltGeoNews, layers.reliefwebHumanitarian, layers.beacons, layers.theaterLabels, layers.signals, layers.countryChoropleth, countryChoropleth, qualityTier, runtimeQualityTier, detailLevel, reducedEffects, viewFocus.altitude, deviceQualityTier, frameWindowsCompleted, layerErrors, layerErrorIsolation, performanceWindowSequence]);

  // Deterministic quality application: high-DPI budget, bloom, texture filtering, and satellite tile ceilings.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.renderer().setPixelRatio(resolveAdaptivePixelRatio(window.devicePixelRatio || 1, viewFocus.altitude, qualityTier));
    if (bloomPassRef.current) {
      bloomPassRef.current.enabled = renderProfile.enableBloom && !reducedEffects;
      bloomPassRef.current.strength = (visualMode === "satellite" ? 0.16 : 0.3) * renderProfile.bloomStrengthScale;
    }
    const anisotropy = resolveTextureAnisotropy(qualityTier, detailLevel, globe.renderer().capabilities.getMaxAnisotropy());
    // eslint-disable-next-line react-hooks/immutability -- three.js texture uniforms are imperative renderer resources, not React state.
    for (const texture of earthTexturesRef.current) texture.anisotropy = anisotropy;
    if (visualMode === "satellite") globe.globeTileEngineMaxLevel(renderProfile.satelliteTileMaxLevel);
  }, [viewFocus.altitude, qualityTier, renderProfile, reducedEffects, detailLevel, visualMode]);

  useEffect(() => () => {
    for (const texture of particleTexturesRef.current.values()) texture.dispose();
    particleTexturesRef.current.clear();
  }, []);


  return (
    <div
      className="absolute inset-0 overflow-hidden bg-black"
      data-render-quality={qualityTier}
      data-reduced-effects={reducedEffects ? "true" : "false"}
      data-scanlines={renderProfile.scanlines ? "on" : "off"}
      data-html-pulse={renderProfile.htmlPulse ? "on" : "off"}
      data-vignette={renderProfile.vignette ? "on" : "off"}
    >
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      <div className="pointer-events-none absolute inset-0 godseye-scanlines" />
      <div className="pointer-events-none absolute inset-0 godseye-vignette" />
      {visualMode === "satellite" && (
        <div className="pointer-events-none absolute bottom-2 right-3 z-10 text-[9px] uppercase tracking-[0.2em] text-white/35">
          Imagery © {ESRI_WORLD_IMAGERY_ATTRIBUTION}
        </div>
      )}
    </div>
  );
}
