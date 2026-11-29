import type { OsintSnapshot } from "@/types/conflict";
import type { OsintChunkDomain, OsintChunkRuntimeState, OsintSnapshotRuntime } from "@/lib/osintSnapshotChunks";
import {
  DOMAIN_FRESHNESS_POLICIES,
  assessOutageWindow,
  assessTleFreshness,
  classifyTimestamp,
  classifyTransportRecords,
  formatAgeCompact,
  naturalEventFreshnessPolicy,
  parseTimestampMs,
  transportSummaryText,
  worstFreshnessState,
  type FreshnessState,
  type TransportFreshnessSummary,
} from "@/lib/freshness";

export type FreshnessLayerKey =
  | "incidents"
  | "orbitalAssets"
  | "aircraft"
  | "civilAviation"
  | "maritime"
  | "environmental"
  | "gpsInterference"
  | "internetOutages"
  | "gdeltGeoNews"
  | "reliefwebHumanitarian";

export type LayerAvailability = "live" | "pending" | "missing" | "empty" | "preserved" | "fallback" | "degraded";
export type LayerFreshnessTone = FreshnessState | LayerAvailability;

export interface LayerFreshnessStatus {
  key: FreshnessLayerKey;
  label: string;
  availability: LayerAvailability;
  tone: LayerFreshnessTone;
  text: string;
  title: string;
  total: number;
  rendered: number | null;
  agingCount: number;
  staleCount: number;
  expiredWithheld: number;
  unknownTimeCount: number;
  transportSummary?: TransportFreshnessSummary;
}

export type LayerFreshnessStatusMap = Record<FreshnessLayerKey, LayerFreshnessStatus>;

const LAYER_LABELS: Record<FreshnessLayerKey, string> = {
  incidents: "Incidents",
  orbitalAssets: "Orbital",
  aircraft: "Mil air",
  civilAviation: "Civil air",
  maritime: "Ships",
  environmental: "Env",
  gpsInterference: "GPS",
  internetOutages: "Outages",
  gdeltGeoNews: "Geo news",
  reliefwebHumanitarian: "Relief",
};

const COLLECTION_CHUNK_DOMAIN: Partial<Record<FreshnessLayerKey, OsintChunkDomain>> = {
  incidents: "conflict",
  orbitalAssets: "orbital",
  aircraft: "transport-aviation",
  civilAviation: "transport-aviation",
  maritime: "maritime",
  environmental: "environmental",
  gpsInterference: "media-context",
  internetOutages: "connectivity",
  gdeltGeoNews: "media-context",
  reliefwebHumanitarian: "humanitarian",
};

function availabilityFromChunk(chunk: OsintChunkRuntimeState | undefined, rowCount: number, preserved = false): LayerAvailability {
  if (!chunk) return rowCount > 0 ? (preserved ? "preserved" : "live") : "pending";
  if (chunk.status === "pending" || chunk.status === "loading") return rowCount > 0 ? (preserved || chunk.stale || chunk.retainedFromPrevious ? "preserved" : "live") : "pending";
  if (chunk.status === "error") return rowCount > 0 ? "degraded" : "missing";
  if (chunk.status === "degraded") return rowCount > 0 ? "degraded" : "missing";
  if (preserved || chunk.retainedFromPrevious || chunk.stale || chunk.retrieval?.preservedOrStale) return "preserved";
  return rowCount > 0 ? "live" : "empty";
}

function availabilityText(availability: LayerAvailability): string {
  switch (availability) {
    case "pending": return "loading";
    case "missing": return "unavailable";
    case "empty": return "0 rows";
    case "preserved": return "preserved";
    case "fallback": return "fallback";
    case "degraded": return "degraded";
    case "live": return "live";
  }
}

function availabilityTitle(availability: LayerAvailability): string {
  switch (availability) {
    case "pending": return "domain chunk loading — no coverage claim";
    case "missing": return "domain chunk unavailable — not zero coverage";
    case "empty": return "domain chunk loaded with zero rows; zero rows are not evidence of zero real-world activity";
    case "preserved": return "preserved/stale retained rows — original retrieval timestamps are not rewritten";
    case "fallback": return "fallback artifact in use — feed freshness is artifact age, not incident occurrence time";
    case "degraded": return "degraded chunk with retained/partial rows — not complete coverage";
    case "live": return "domain chunk loaded";
  }
}

function stateCounts<T extends { assessment: { state: FreshnessState } }>(entries: T[]) {
  return {
    agingCount: entries.filter((entry) => entry.assessment.state === "aging").length,
    staleCount: entries.filter((entry) => entry.assessment.state === "stale").length,
    unknownTimeCount: entries.filter((entry) => ["missing", "invalid", "future", "unknown"].includes(entry.assessment.state)).length,
    worst: worstFreshnessState(entries.map((entry) => entry.assessment.state)),
  };
}

function temporalText(counts: { agingCount: number; staleCount: number; unknownTimeCount: number }, total: number, expiredWithheld = 0): string {
  const parts: string[] = [];
  if (counts.staleCount) parts.push(`${counts.staleCount} stale`);
  if (counts.agingCount) parts.push(`${counts.agingCount} aging`);
  if (expiredWithheld) parts.push(`${expiredWithheld} exp`);
  if (counts.unknownTimeCount) parts.push(`${counts.unknownTimeCount} time?`);
  return parts.length > 0 ? parts.join(" · ") : total > 0 ? "fresh" : "0 rows";
}

function statusBase(key: FreshnessLayerKey, availability: LayerAvailability, total: number): LayerFreshnessStatus {
  return {
    key,
    label: LAYER_LABELS[key],
    availability,
    tone: availability === "live" ? "unknown" : availability,
    text: availabilityText(availability),
    title: availabilityTitle(availability),
    total,
    rendered: null,
    agingCount: 0,
    staleCount: 0,
    expiredWithheld: 0,
    unknownTimeCount: 0,
  };
}

function withTemporalCounts(
  base: LayerFreshnessStatus,
  counts: { agingCount: number; staleCount: number; unknownTimeCount: number; worst: FreshnessState },
  detail: string,
  expiredWithheld = 0,
): LayerFreshnessStatus {
  const temporal = temporalText(counts, base.total, expiredWithheld);
  const availabilityPrefix = base.availability === "live" ? "" : `${availabilityText(base.availability)} · `;
  const tone: LayerFreshnessTone = base.availability === "live" ? counts.worst : base.availability;
  return {
    ...base,
    tone,
    text: `${availabilityPrefix}${temporal}`,
    title: `${availabilityTitle(base.availability)} — ${detail}`,
    agingCount: counts.agingCount,
    staleCount: counts.staleCount,
    expiredWithheld,
    unknownTimeCount: counts.unknownTimeCount,
  };
}

function newestTimestamp(values: unknown[]): number | null {
  let newest: number | null = null;
  for (const value of values) {
    const ms = parseTimestampMs(value);
    if (ms !== null && (newest === null || ms > newest)) newest = ms;
  }
  return newest;
}

function singleTimestampStatus(input: {
  key: FreshnessLayerKey;
  availability: LayerAvailability;
  total: number;
  timestamp: unknown;
  nowMs: number;
  policy: (typeof DOMAIN_FRESHNESS_POLICIES)[keyof typeof DOMAIN_FRESHNESS_POLICIES];
  timeLabel: string;
  detail: string;
}): LayerFreshnessStatus {
  const base = statusBase(input.key, input.availability, input.total);
  const assessment = classifyTimestamp({ timestamp: input.timestamp, nowMs: input.nowMs, policy: input.policy, timeLabel: input.timeLabel });
  const age = assessment.ageSeconds !== null ? formatAgeCompact(assessment.ageSeconds) : null;
  const counts = {
    agingCount: assessment.state === "aging" ? 1 : 0,
    staleCount: assessment.state === "stale" ? 1 : 0,
    unknownTimeCount: ["missing", "invalid", "future", "unknown"].includes(assessment.state) ? 1 : 0,
    worst: assessment.state,
  };
  const result = withTemporalCounts(base, counts, `${input.detail}; ${assessment.detail}`);
  if (input.availability === "live" && age && assessment.state !== "expired") {
    result.text = assessment.state === "fresh" ? `fresh ${age}` : `${assessment.shortLabel} ${age}`;
  }
  return result;
}

function transportStatus(input: {
  key: "aircraft" | "civilAviation" | "maritime";
  availability: LayerAvailability;
  summary: TransportFreshnessSummary;
  domainLabel: string;
}): LayerFreshnessStatus {
  const base = statusBase(input.key, input.availability, input.summary.total);
  const result = withTemporalCounts(
    base,
    {
      agingCount: input.summary.aging,
      staleCount: input.summary.stale,
      unknownTimeCount: input.summary.missing + input.summary.invalid + input.summary.future + input.summary.unknown,
      worst: input.summary.worstRenderedState,
    },
    `${input.domainLabel}: ${transportSummaryText(input.summary)}; missing timestamps remain visible but are not projected`,
    input.summary.withheldExpired,
  );
  result.rendered = input.summary.renderable;
  result.transportSummary = input.summary;
  return result;
}

export function resolveLayerFreshnessStatuses(input: {
  snapshot: OsintSnapshot;
  runtime?: OsintSnapshotRuntime | null;
  nowMs: number | null;
  conflictSource?: "live" | "fallback" | null;
  conflictLoading?: boolean;
  conflictError?: string | null;
  conflictLastUpdated?: string | number | null;
  conflictEventCount?: number;
}): LayerFreshnessStatusMap {
  const nowMs = input.nowMs ?? Number.NaN;
  const snapshot = input.snapshot;
  const runtime = input.runtime ?? null;
  const chunk = (key: FreshnessLayerKey) => {
    const domain = COLLECTION_CHUNK_DOMAIN[key];
    return domain ? runtime?.chunks?.[domain] : undefined;
  };

  const military = classifyTransportRecords(
    snapshot.militaryAircraft,
    (item) => item.lastContact ?? null,
    DOMAIN_FRESHNESS_POLICIES["military-aviation"],
    nowMs,
    "military position contact",
  );
  const civil = classifyTransportRecords(
    snapshot.aircraft,
    (item) => item.lastContact,
    DOMAIN_FRESHNESS_POLICIES["civil-aviation"],
    nowMs,
    "civil position contact",
  );
  const vessels = classifyTransportRecords(
    snapshot.vessels,
    (item) => item.timestamp,
    DOMAIN_FRESHNESS_POLICIES["ais-vessel"],
    nowMs,
    "AIS position report",
  );

  const tleEntries = snapshot.satellites.map((satellite) => assessTleFreshness(satellite.epoch ?? satellite.line1, nowMs));
  const tleCounts = stateCounts(tleEntries);
  const orbitalBase = statusBase("orbitalAssets", availabilityFromChunk(chunk("orbitalAssets"), snapshot.satellites.length + snapshot.launches.length), snapshot.satellites.length + snapshot.launches.length);
  const orbital = withTemporalCounts(
    orbitalBase,
    tleCounts,
    `${snapshot.satellites.length} TLE ephemerides; stale TLEs stay visible with propagation uncertainty and are never represented as measured positions`,
  );
  if (orbital.availability === "live" && orbital.text === "fresh") orbital.text = "TLE current";

  const environmentalEntries = snapshot.naturalEvents.map((event) => ({
    assessment: classifyTimestamp({
      timestamp: event.occurredAt,
      nowMs,
      policy: naturalEventFreshnessPolicy(event.id),
      timeLabel: "environmental event time",
    }),
  }));
  const environmental = withTemporalCounts(
    statusBase("environmental", availabilityFromChunk(chunk("environmental"), snapshot.naturalEvents.length), snapshot.naturalEvents.length),
    stateCounts(environmentalEntries),
    "event occurrence/update age is disclosed; fixed historical events are not expired or converted into feed-staleness claims",
  );

  const gpsEntries = snapshot.gpsInterference.map((cell) => ({
    assessment: classifyTimestamp({
      timestamp: cell.observedAt ?? null,
      nowMs,
      policy: DOMAIN_FRESHNESS_POLICIES["gps-interference"],
      timeLabel: "daily interference-grid date",
    }),
  }));
  const gps = withTemporalCounts(
    statusBase("gpsInterference", availabilityFromChunk(chunk("gpsInterference"), snapshot.gpsInterference.length), snapshot.gpsInterference.length),
    stateCounts(gpsEntries),
    "daily H3 measurement-grid date; rows without publisher dates remain visible with unknown-age labeling",
  );

  const outageMetaPreserved = snapshot.internetOutageMeta?.status === "preserved";
  const outageNewest = newestTimestamp(snapshot.internetOutages.map((outage) => outage.until ?? outage.from));
  const outages = singleTimestampStatus({
    key: "internetOutages",
    availability: availabilityFromChunk(chunk("internetOutages"), snapshot.internetOutages.length, outageMetaPreserved),
    total: snapshot.internetOutages.length,
    timestamp: outageNewest,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["connectivity-outage"],
    timeLabel: "newest outage-window end",
    detail: "IODA windows are measurement intervals; query-horizon matches are not verified as ongoing now",
  });
  const horizonCount = snapshot.internetOutages.filter((outage) => assessOutageWindow({ from: outage.from, until: outage.until, untilEqualsQueryHorizon: outage.untilEqualsQueryHorizon, nowMs }).phase === "possibly-ongoing-at-query-horizon").length;
  if (horizonCount > 0) outages.title += `; ${horizonCount} detections reached the publisher query horizon`;

  const gdeltNewest = newestTimestamp(snapshot.gdeltGeoNews.flatMap((mention) => [mention.seenAt, mention.slotTime]));
  const gdelt = singleTimestampStatus({
    key: "gdeltGeoNews",
    availability: availabilityFromChunk(chunk("gdeltGeoNews"), snapshot.gdeltGeoNews.length),
    total: snapshot.gdeltGeoNews.length,
    timestamp: gdeltNewest,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["media-attention"],
    timeLabel: "newest media observation",
    detail: "GDELT seenAt/slotTime measures media observation, not event occurrence",
  });

  const reliefNewest = newestTimestamp(snapshot.reliefwebRecords.flatMap((record) => [record.publisherTimestamp, record.dates?.changed, record.dates?.created, record.dates?.original]));
  const relief = singleTimestampStatus({
    key: "reliefwebHumanitarian",
    availability: availabilityFromChunk(chunk("reliefwebHumanitarian"), snapshot.reliefwebRecords.length, snapshot.reliefwebMeta?.status === "preserved"),
    total: snapshot.reliefwebRecords.length,
    timestamp: reliefNewest,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["humanitarian-context"],
    timeLabel: "newest humanitarian report metadata time",
    detail: "ReliefWeb rows are symbolic humanitarian metadata, not incident locations or incident verification",
  });

  const conflictAvailability: LayerAvailability = input.conflictLoading
    ? "pending"
    : input.conflictSource === "fallback"
      ? "fallback"
      : input.conflictError
        ? "degraded"
        : (input.conflictEventCount ?? 0) > 0
          ? "live"
          : "empty";
  const incidents = singleTimestampStatus({
    key: "incidents",
    availability: conflictAvailability,
    total: input.conflictEventCount ?? 0,
    timestamp: input.conflictLastUpdated ?? null,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["conflict-intelligence"],
    timeLabel: "conflict feed retrieval",
    detail: "incident occurrence time is separate from live-feed/fallback artifact freshness",
  });

  return {
    incidents,
    orbitalAssets: orbital,
    aircraft: transportStatus({ key: "aircraft", availability: availabilityFromChunk(chunk("aircraft"), snapshot.militaryAircraft.length), summary: military.summary, domainLabel: "military aviation" }),
    civilAviation: transportStatus({ key: "civilAviation", availability: availabilityFromChunk(chunk("civilAviation"), snapshot.aircraft.length), summary: civil.summary, domainLabel: "civil aviation" }),
    maritime: transportStatus({ key: "maritime", availability: availabilityFromChunk(chunk("maritime"), snapshot.vessels.length), summary: vessels.summary, domainLabel: "AIS maritime" }),
    environmental,
    gpsInterference: gps,
    internetOutages: outages,
    gdeltGeoNews: gdelt,
    reliefwebHumanitarian: relief,
  };
}

export function summarizeLayerFreshness(statuses: Partial<Record<FreshnessLayerKey, LayerFreshnessStatus>>): {
  attentionCount: number;
  preservedCount: number;
  missingCount: number;
  expiredWithheld: number;
  text: string;
} {
  const values = Object.values(statuses).filter((status): status is LayerFreshnessStatus => Boolean(status));
  const attention = values.filter((status) => ["aging", "stale", "expired", "preserved", "fallback", "degraded", "missing"].includes(status.tone));
  const expiredWithheld = values.reduce((sum, status) => sum + status.expiredWithheld, 0);
  const missingCount = values.filter((status) => status.availability === "missing").length;
  const preservedCount = values.filter((status) => status.availability === "preserved" || status.availability === "fallback" || status.availability === "degraded").length;
  const parts: string[] = [];
  if (attention.length) parts.push(`${attention.length} layer${attention.length === 1 ? "" : "s"} need age/provenance attention`);
  if (expiredWithheld) parts.push(`${expiredWithheld} expired transport positions withheld`);
  if (!parts.length) parts.push("enabled data layers within freshness envelopes");
  return { attentionCount: attention.length, preservedCount, missingCount, expiredWithheld, text: parts.join(" · ") };
}
