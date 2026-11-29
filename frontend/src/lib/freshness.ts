/**
 * Deterministic domain-aware freshness and staleness semantics.
 *
 * The vocabulary deliberately distinguishes four different clocks:
 * - event occurrence time (a historical incident or scheduled launch),
 * - source row/contact time (when a position/report was observed),
 * - retrieval/artifact time (when this application fetched or preserved it), and
 * - render/propagation time (the instant a derived position is drawn).
 *
 * Missing or malformed timestamps never become fresh by default, timestamps in the
 * future are not treated as negative ages, and records with unknown temporal metadata
 * are never silently discarded merely because their freshness cannot be evaluated.
 */

export const SECOND_SECONDS = 1;
export const MINUTE_SECONDS = 60;
export const HOUR_SECONDS = 60 * MINUTE_SECONDS;
export const DAY_SECONDS = 24 * HOUR_SECONDS;

export type FreshnessState =
  | "fresh"
  | "aging"
  | "stale"
  | "expired"
  | "missing"
  | "invalid"
  | "future"
  | "unknown";

export type RetentionKind =
  | "live"
  | "preserved"
  | "fallback"
  | "stale-retained"
  | "degraded";

export interface FreshnessPolicy {
  /** First threshold at which consumers should see an aging treatment. */
  warnAfterSeconds: number;
  /** Domain/source threshold at which the value is stale for current-situation use. */
  staleAfterSeconds: number;
  /**
   * Optional hard position lifetime. Expiration applies only where a stale position
   * would otherwise masquerade as a current position (not to historical events,
   * ephemerides, catalogs, humanitarian context, or scheduled launches).
   */
  expireAfterSeconds?: number | null;
  /** Small tolerated publisher/clock skew. Larger positive offsets are explicit future timestamps. */
  futureToleranceSeconds?: number;
  timestampBasis: string;
  recordTimeMeaning: string;
  disposalSemantics: string;
}

export interface FreshnessAssessment {
  state: FreshnessState;
  timestampMs: number | null;
  /** Non-negative elapsed age in seconds; null when missing, invalid, unknown, or materially future. */
  ageSeconds: number | null;
  /** Positive amount by which a timestamp lies beyond the configured clock-skew tolerance. */
  futureBySeconds: number | null;
  policy: FreshnessPolicy;
  stateLabel: string;
  shortLabel: string;
  detail: string;
}

export type FreshnessDomain =
  | "conflict-intelligence"
  | "military-aviation"
  | "civil-aviation"
  | "ais-vessel"
  | "satellite-tle"
  | "space-launch"
  | "environmental-event"
  | "gps-interference"
  | "connectivity-outage"
  | "media-attention"
  | "humanitarian-context"
  | "cyber-evidence"
  | "webcam-imagery";

const policy = (
  warnAfterSeconds: number,
  staleAfterSeconds: number,
  timestampBasis: string,
  recordTimeMeaning: string,
  disposalSemantics: string,
  expireAfterSeconds: number | null = null,
): FreshnessPolicy => ({
  warnAfterSeconds,
  staleAfterSeconds,
  expireAfterSeconds,
  futureToleranceSeconds: 5 * MINUTE_SECONDS,
  timestampBasis,
  recordTimeMeaning,
  disposalSemantics,
});

/**
 * Frontend copies of the canonical registry freshness envelopes in
 * scripts/source-registry.json. They are intentionally explicit rather than fetched
 * at render time so validation can test exact behavior offline. When a registry
 * cadence changes, these values and validate-freshness.mjs must be reviewed together.
 */
export const DOMAIN_FRESHNESS_POLICIES: Record<FreshnessDomain, FreshnessPolicy> = {
  "conflict-intelligence": policy(
    6 * HOUR_SECONDS,
    DAY_SECONDS,
    "artifact generation plus source record update time",
    "incident occurrence/update time, not feed retrieval time",
    "historical conflict records are never expired; fallback or feed age is labeled separately",
  ),
  "military-aviation": policy(
    30 * MINUTE_SECONDS,
    2 * HOUR_SECONDS,
    "per-aircraft seen_pos/contact time when supplied; otherwise snapshot retrieval only",
    "last observed aircraft position time",
    "positions older than six hours are withheld from the current-position layer and disclosed in render accounting",
    6 * HOUR_SECONDS,
  ),
  "civil-aviation": policy(
    30 * MINUTE_SECONDS,
    2 * HOUR_SECONDS,
    "OpenSky lastContact state-vector time",
    "last observed aircraft position time",
    "positions older than six hours are withheld from the current-position layer and disclosed in render accounting",
    6 * HOUR_SECONDS,
  ),
  "ais-vessel": policy(
    30 * MINUTE_SECONDS,
    2 * HOUR_SECONDS,
    "AIS position-report timestamp",
    "last observed vessel position time",
    "positions older than twenty-four hours are withheld from the current-position layer and disclosed in render accounting",
    DAY_SECONDS,
  ),
  "satellite-tle": policy(
    3 * HOUR_SECONDS,
    8 * HOUR_SECONDS,
    "packed two-line-element epoch",
    "ephemeris epoch, not a measured position time",
    "stale TLEs remain visible with propagation-uncertainty treatment because satellites do not stop existing when an ephemeris ages",
  ),
  "space-launch": policy(
    12 * HOUR_SECONDS,
    3 * DAY_SECONDS,
    "published NET schedule time plus artifact retrieval time",
    "scheduled event time (often future), not evidence that a launch occurred",
    "scheduled launch records are never expired; passed NETs are labeled without inferring outcome",
  ),
  "environmental-event": policy(
    HOUR_SECONDS,
    DAY_SECONDS,
    "event timestamp supplied by USGS/EONET/GDACS/FIRMS/NOAA",
    "event occurrence or update time; fixed historical events do not move",
    "environmental records are never expired; age is disclosed because occurrence age is not the same as feed staleness",
  ),
  "gps-interference": policy(
    30 * HOUR_SECONDS,
    3 * DAY_SECONDS,
    "publisher date of the daily H3 interference grid",
    "daily measurement-grid date, not a per-aircraft interference instant",
    "historical daily grids remain visible with muted treatment and explicit measurement date",
  ),
  "connectivity-outage": policy(
    HOUR_SECONDS,
    6 * HOUR_SECONDS,
    "IODA event window and query horizon",
    "detection-window end/query horizon, not proof that connectivity is still impaired",
    "ended or preserved outage detections remain visible only with explicit window/preservation labeling",
  ),
  "media-attention": policy(
    45 * MINUTE_SECONDS,
    3 * HOUR_SECONDS,
    "GDELT article seendate or 15-minute collection slot",
    "media observation/collection time, not event occurrence time",
    "old media mentions remain historical context with age labels and are never promoted to incidents",
  ),
  "humanitarian-context": policy(
    2 * HOUR_SECONDS,
    12 * HOUR_SECONDS,
    "ReliefWeb publisher timestamp or document date metadata",
    "report publication/update time, not incident occurrence or verification time",
    "humanitarian reports remain contextual records regardless of age; age is disclosed without implying incident currency",
  ),
  "cyber-evidence": policy(
    6 * HOUR_SECONDS,
    2 * DAY_SECONDS,
    "NVD/API retrieval time and source catalog timestamps",
    "enrichment retrieval/catalog time, not exploit activity time",
    "cyber catalog records are never expired; preserved cache rows retain original retrieval timestamps",
  ),
  "webcam-imagery": policy(
    30 * MINUTE_SECONDS,
    DAY_SECONDS,
    "provider image/update timestamp when supplied",
    "image capture or provider update time",
    "unavailable webcam data remains absent; no synthetic imagery or coverage is created",
  ),
};

const NATURAL_EVENT_POLICIES: Array<{ prefix: RegExp; warnAfterSeconds: number; staleAfterSeconds: number; basis: string }> = [
  { prefix: /^noaa-/i, warnAfterSeconds: 30 * MINUTE_SECONDS, staleAfterSeconds: 2 * HOUR_SECONDS, basis: "NOAA alert/event update time" },
  { prefix: /^usgs-/i, warnAfterSeconds: HOUR_SECONDS, staleAfterSeconds: DAY_SECONDS, basis: "USGS earthquake event time" },
  { prefix: /^firms-/i, warnAfterSeconds: 4 * HOUR_SECONDS, staleAfterSeconds: DAY_SECONDS, basis: "NASA FIRMS active-fire observation time" },
  { prefix: /^gdacs-/i, warnAfterSeconds: 2 * HOUR_SECONDS, staleAfterSeconds: DAY_SECONDS, basis: "GDACS event update time" },
  { prefix: /^eonet_/i, warnAfterSeconds: 2 * HOUR_SECONDS, staleAfterSeconds: DAY_SECONDS, basis: "NASA EONET event geometry time" },
];

export function naturalEventFreshnessPolicy(id: string | null | undefined): FreshnessPolicy {
  const value = id ?? "";
  const match = NATURAL_EVENT_POLICIES.find((entry) => entry.prefix.test(value));
  if (!match) return DOMAIN_FRESHNESS_POLICIES["environmental-event"];
  return policy(
    match.warnAfterSeconds,
    match.staleAfterSeconds,
    match.basis,
    "event occurrence or update time; fixed historical events do not move",
    "environmental records are never expired; age is disclosed because occurrence age is not the same as feed staleness",
  );
}

/** Parse ISO/date-only, Unix seconds/milliseconds, and GDELT compact UTC timestamps. */
export function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value > 10_000_000_000 ? Math.round(value) : Math.round(value * 1000);
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;

  const gdelt = text.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i);
  if (gdelt) {
    const [year, month, day, hour, minute, second] = gdelt.slice(1).map(Number);
    return validUtcMs(year, month, day, hour, minute, second);
  }

  // Numeric strings are accepted only at ordinary Unix second/millisecond widths;
  // arbitrary digit strings (including compact dates) are not silently reinterpreted.
  if (/^\d{10}$/.test(text)) return Number(text) * 1000;
  if (/^\d{13}$/.test(text)) return Number(text);

  // Strict ISO-8601 subset: date-only or YYYY-MM-DD HH:mm:ss[.fff] with optional
  // Z/±HH:mm zone. Naive times are interpreted as UTC rather than host-local time so
  // validation and rendering are machine independent. Components are round-trip
  // checked because Date.parse normalizes some impossible dates in JavaScript.
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?)?$/i);
  if (!iso) return null;
  const year = Number(iso[1]);
  const month = Number(iso[2]);
  const day = Number(iso[3]);
  const hour = iso[4] === undefined ? 0 : Number(iso[4]);
  const minute = iso[5] === undefined ? 0 : Number(iso[5]);
  const second = iso[6] === undefined ? 0 : Number(iso[6]);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const millisecond = iso[7] ? Math.round(Number(`0${iso[7]}`) * 1000) : 0;
  if (millisecond >= 1000) return null;
  const localMs = validUtcMs(year, month, day, hour, minute, second);
  if (localMs === null) return null;
  const zone = iso[8];
  if (!zone || zone.toUpperCase() === "Z") return localMs + millisecond;
  const zoneMatch = zone.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (!zoneMatch) return null;
  const offsetMinutes = Number(zoneMatch[2]) * 60 + Number(zoneMatch[3]);
  if (Number(zoneMatch[2]) > 14 || Number(zoneMatch[3]) > 59) return null;
  return localMs + millisecond + (zoneMatch[1] === "+" ? -offsetMinutes : offsetMinutes) * 60_000;
}

function validUtcMs(year: number, month: number, day: number, hour: number, minute: number, second: number): number | null {
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 60) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59));
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return ms;
}

/**
 * Parse a packed TLE epoch (`YYDDD.dddddddd`) or the epoch field in a line-1 string.
 * Two-digit years follow the TLE convention: 57-99 are 1957-1999, 00-56 are 2000-2056.
 */
export function parseTleEpochMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (/^1\s/.test(text) && text.length >= 32) text = text.slice(18, 32).trim();
  const match = text.match(/^(\d{2})(\d{3}(?:\.\d+)?)$/);
  if (!match) return null;
  const shortYear = Number(match[1]);
  const year = shortYear >= 57 ? 1900 + shortYear : 2000 + shortYear;
  const dayOfYear = Number(match[2]);
  if (!Number.isFinite(dayOfYear) || dayOfYear < 1) return null;
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (dayOfYear >= (isLeap ? 367 : 366)) return null;
  return Math.round(Date.UTC(year, 0, 1) + (dayOfYear - 1) * DAY_SECONDS * 1000);
}

export function formatDurationCompact(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "unknown";
  const sign = seconds < 0 ? "-" : "";
  const abs = Math.floor(Math.abs(seconds));
  if (abs < MINUTE_SECONDS) return `${sign}${abs}s`;
  if (abs < HOUR_SECONDS) return `${sign}${Math.floor(abs / MINUTE_SECONDS)}m`;
  if (abs < DAY_SECONDS) {
    const hours = Math.floor(abs / HOUR_SECONDS);
    const minutes = Math.floor((abs % HOUR_SECONDS) / MINUTE_SECONDS);
    return `${sign}${hours}h${minutes ? ` ${minutes}m` : ""}`;
  }
  if (abs < 365 * DAY_SECONDS) {
    const days = Math.floor(abs / DAY_SECONDS);
    const hours = Math.floor((abs % DAY_SECONDS) / HOUR_SECONDS);
    return `${sign}${days}d${hours ? ` ${hours}h` : ""}`;
  }
  const years = Math.floor(abs / (365 * DAY_SECONDS));
  const days = Math.floor((abs % (365 * DAY_SECONDS)) / DAY_SECONDS);
  return `${sign}${years}y${days ? ` ${days}d` : ""}`;
}

export function formatAgeCompact(ageSeconds: number | null | undefined): string {
  if (ageSeconds === null || ageSeconds === undefined || !Number.isFinite(ageSeconds)) return "age unknown";
  return formatDurationCompact(ageSeconds);
}

export function formatAgeLong(ageSeconds: number | null | undefined): string {
  if (ageSeconds === null || ageSeconds === undefined || !Number.isFinite(ageSeconds)) return "age unknown";
  const abs = Math.floor(Math.max(0, ageSeconds));
  const plural = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;
  if (abs < MINUTE_SECONDS) return plural(abs, "second");
  if (abs < HOUR_SECONDS) return plural(Math.floor(abs / MINUTE_SECONDS), "minute");
  if (abs < DAY_SECONDS) {
    const hours = Math.floor(abs / HOUR_SECONDS);
    const minutes = Math.floor((abs % HOUR_SECONDS) / MINUTE_SECONDS);
    return minutes ? `${plural(hours, "hour")} ${plural(minutes, "minute")}` : plural(hours, "hour");
  }
  if (abs < 365 * DAY_SECONDS) {
    const days = Math.floor(abs / DAY_SECONDS);
    const hours = Math.floor((abs % DAY_SECONDS) / HOUR_SECONDS);
    return hours ? `${plural(days, "day")} ${plural(hours, "hour")}` : plural(days, "day");
  }
  return plural(Math.floor(abs / (365 * DAY_SECONDS)), "year");
}

const STATE_LABELS: Record<FreshnessState, [string, string]> = {
  fresh: ["fresh", "fresh"],
  aging: ["aging", "aging"],
  stale: ["stale", "stale"],
  expired: ["expired", "expired"],
  missing: ["timestamp missing", "no time"],
  invalid: ["timestamp invalid", "bad time"],
  future: ["future timestamp", "future"],
  unknown: ["freshness unknown", "unknown"],
};

export function freshnessStateRank(state: FreshnessState): number {
  switch (state) {
    case "expired": return 7;
    case "stale": return 6;
    case "future": return 5;
    case "invalid": return 4;
    case "aging": return 3;
    case "missing": return 2;
    case "unknown": return 1;
    case "fresh": return 0;
  }
}

export function worstFreshnessState(states: Iterable<FreshnessState>): FreshnessState {
  let worst: FreshnessState = "fresh";
  let rank = -1;
  for (const state of states) {
    const next = freshnessStateRank(state);
    if (next > rank) {
      rank = next;
      worst = state;
    }
  }
  return rank < 0 ? "unknown" : worst;
}

export function classifyTimestamp(input: {
  timestamp: unknown;
  nowMs: number;
  policy: FreshnessPolicy;
  timeLabel?: string;
}): FreshnessAssessment {
  const { timestamp, nowMs, policy: thresholds } = input;
  const timeLabel = input.timeLabel ?? "timestamp";
  const base = {
    timestampMs: null,
    ageSeconds: null,
    futureBySeconds: null,
    policy: thresholds,
  };
  if (!Number.isFinite(nowMs)) {
    return {
      ...base,
      state: "unknown",
      stateLabel: STATE_LABELS.unknown[0],
      shortLabel: STATE_LABELS.unknown[1],
      detail: `comparison time is unavailable, so ${timeLabel} freshness cannot be evaluated`,
    };
  }
  const timestampMs = parseTimestampMs(timestamp);
  if (timestampMs === null) {
    const missing = timestamp === null || timestamp === undefined || (typeof timestamp === "string" && timestamp.trim() === "");
    const state: FreshnessState = missing ? "missing" : "invalid";
    return {
      ...base,
      state,
      stateLabel: STATE_LABELS[state][0],
      shortLabel: STATE_LABELS[state][1],
      detail: missing
        ? `${timeLabel} is missing; freshness is unknown rather than assumed fresh or stale`
        : `${timeLabel} is malformed; freshness is unknown rather than assumed fresh or stale`,
    };
  }

  const tolerance = thresholds.futureToleranceSeconds ?? 5 * MINUTE_SECONDS;
  const offsetSeconds = Math.floor((nowMs - timestampMs) / 1000);
  if (-offsetSeconds > tolerance) {
    return {
      ...base,
      timestampMs,
      futureBySeconds: -offsetSeconds,
      state: "future",
      stateLabel: STATE_LABELS.future[0],
      shortLabel: STATE_LABELS.future[1],
      detail: `${timeLabel} is ${formatDurationCompact(-offsetSeconds)} in the future; it is not treated as evidence of freshness or staleness`,
    };
  }

  const ageSeconds = Math.max(0, offsetSeconds);
  let state: FreshnessState = "fresh";
  if (thresholds.expireAfterSeconds !== null && thresholds.expireAfterSeconds !== undefined && ageSeconds >= thresholds.expireAfterSeconds) state = "expired";
  else if (ageSeconds >= thresholds.staleAfterSeconds) state = "stale";
  else if (ageSeconds >= thresholds.warnAfterSeconds) state = "aging";
  const age = formatDurationCompact(ageSeconds);
  const detail = state === "fresh"
    ? `${timeLabel} age ${age}; within the domain warn threshold of ${formatDurationCompact(thresholds.warnAfterSeconds)}`
    : state === "aging"
      ? `${timeLabel} age ${age}; beyond the aging threshold of ${formatDurationCompact(thresholds.warnAfterSeconds)}`
      : state === "stale"
        ? `${timeLabel} age ${age}; beyond the stale threshold of ${formatDurationCompact(thresholds.staleAfterSeconds)}`
        : `${timeLabel} age ${age}; beyond the hard position lifetime of ${formatDurationCompact(thresholds.expireAfterSeconds ?? 0)}`;
  return {
    timestampMs,
    ageSeconds,
    futureBySeconds: null,
    policy: thresholds,
    state,
    stateLabel: STATE_LABELS[state][0],
    shortLabel: STATE_LABELS[state][1],
    detail,
  };
}

export function freshnessAssessmentLine(assessment: FreshnessAssessment, timeLabel = "timestamp"): string {
  if (assessment.state === "missing") return `${timeLabel} missing — age unknown`;
  if (assessment.state === "invalid") return `${timeLabel} invalid — age unknown`;
  if (assessment.state === "future") return `${timeLabel} is in the future — not freshness evidence`;
  if (assessment.state === "unknown") return `${timeLabel} freshness unknown`;
  return `${timeLabel} age ${formatAgeCompact(assessment.ageSeconds)} — ${assessment.stateLabel}`;
}

export interface FreshnessVisualTreatment {
  alphaScale: number;
  desaturate: number;
  borderScale: number;
  renderPosition: boolean;
}

export function freshnessVisualTreatment(state: FreshnessState): FreshnessVisualTreatment {
  switch (state) {
    case "fresh": return { alphaScale: 1, desaturate: 0, borderScale: 1, renderPosition: true };
    case "aging": return { alphaScale: 0.84, desaturate: 0.12, borderScale: 0.9, renderPosition: true };
    case "stale": return { alphaScale: 0.58, desaturate: 0.38, borderScale: 0.7, renderPosition: true };
    case "expired": return { alphaScale: 0, desaturate: 0.7, borderScale: 0, renderPosition: false };
    case "invalid": return { alphaScale: 0.72, desaturate: 0.22, borderScale: 0.85, renderPosition: true };
    case "future": return { alphaScale: 0.82, desaturate: 0.12, borderScale: 0.9, renderPosition: true };
    case "missing": return { alphaScale: 0.88, desaturate: 0.08, borderScale: 0.92, renderPosition: true };
    case "unknown": return { alphaScale: 0.88, desaturate: 0.08, borderScale: 0.92, renderPosition: true };
  }
}

export function retentionAlphaScale(retention: RetentionKind | null | undefined): number {
  switch (retention) {
    case "preserved": return 0.78;
    case "stale-retained": return 0.72;
    case "fallback": return 0.86;
    case "degraded": return 0.86;
    case "live":
    case null:
    case undefined:
      return 1;
  }
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!match) return null;
  const value = match[1];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/** Return an rgba() color with restrained freshness decay; unknown colors pass through as hex. */
export function colorWithFreshness(hex: string, state: FreshnessState, baseAlpha = 1, retention: RetentionKind | null = null): string {
  const rgb = hexToRgb(hex);
  const treatment = freshnessVisualTreatment(state);
  if (!rgb) return hex;
  const [r0, g0, b0] = rgb;
  const luminance = Math.round(0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0);
  const mix = treatment.desaturate;
  const r = Math.round(r0 + (luminance - r0) * mix);
  const g = Math.round(g0 + (luminance - g0) * mix);
  const b = Math.round(b0 + (luminance - b0) * mix);
  const alpha = Math.max(0, Math.min(1, baseAlpha * treatment.alphaScale * retentionAlphaScale(retention)));
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
}

export interface TransportRecordAssessment<T> {
  record: T;
  assessment: FreshnessAssessment;
  renderPosition: boolean;
  projectTrack: boolean;
}

export interface TransportFreshnessSummary {
  total: number;
  fresh: number;
  aging: number;
  stale: number;
  expired: number;
  missing: number;
  invalid: number;
  future: number;
  unknown: number;
  renderable: number;
  withheldExpired: number;
  trackProjectable: number;
  worstRenderedState: FreshnessState;
}

export function classifyTransportRecords<T>(
  records: readonly T[],
  timestampOf: (record: T) => unknown,
  transportPolicy: FreshnessPolicy,
  nowMs: number,
  timeLabel = "position contact time",
): { entries: Array<TransportRecordAssessment<T>>; summary: TransportFreshnessSummary } {
  const entries = records.map((record) => {
    const assessment = classifyTimestamp({ timestamp: timestampOf(record), nowMs, policy: transportPolicy, timeLabel });
    return {
      record,
      assessment,
      renderPosition: assessment.state !== "expired",
      projectTrack: assessment.state === "fresh" || assessment.state === "aging",
    };
  });
  const summary: TransportFreshnessSummary = {
    total: entries.length,
    fresh: 0,
    aging: 0,
    stale: 0,
    expired: 0,
    missing: 0,
    invalid: 0,
    future: 0,
    unknown: 0,
    renderable: 0,
    withheldExpired: 0,
    trackProjectable: 0,
    worstRenderedState: "unknown",
  };
  for (const entry of entries) {
    summary[entry.assessment.state] += 1;
    if (entry.renderPosition) summary.renderable += 1;
    else summary.withheldExpired += 1;
    if (entry.projectTrack) summary.trackProjectable += 1;
  }
  summary.worstRenderedState = worstFreshnessState(entries.filter((entry) => entry.renderPosition).map((entry) => entry.assessment.state));
  return { entries, summary };
}

export function transportSummaryText(summary: TransportFreshnessSummary): string {
  const parts = [
    `${summary.renderable}/${summary.total} positions rendered`,
  ];
  if (summary.aging) parts.push(`${summary.aging} aging`);
  if (summary.stale) parts.push(`${summary.stale} stale last-known`);
  if (summary.withheldExpired) parts.push(`${summary.withheldExpired} expired withheld`);
  if (summary.missing || summary.invalid || summary.unknown) parts.push(`${summary.missing + summary.invalid + summary.unknown} time unknown`);
  return parts.join(" · ");
}

export type TlePropagationCaution = "none" | "elevated" | "high" | "unknown";

export interface TleFreshnessAssessment {
  epochMs: number | null;
  assessment: FreshnessAssessment;
  propagationCaution: TlePropagationCaution;
  propagationText: string;
}

export function assessTleFreshness(epoch: unknown, nowMs: number): TleFreshnessAssessment {
  const epochMs = parseTleEpochMs(epoch);
  const assessment = classifyTimestamp({
    timestamp: epochMs,
    nowMs,
    policy: DOMAIN_FRESHNESS_POLICIES["satellite-tle"],
    timeLabel: "TLE epoch",
  });
  let propagationCaution: TlePropagationCaution = "unknown";
  if (assessment.state === "fresh") propagationCaution = "none";
  else if (assessment.state === "aging") propagationCaution = "elevated";
  else if (assessment.state === "stale" || assessment.state === "expired") propagationCaution = "high";
  const propagationText = propagationCaution === "none"
    ? "TLE epoch is within the registry freshness envelope; rendered position is propagated, not measured"
    : propagationCaution === "elevated"
      ? "TLE is aging; propagated-position uncertainty is increasing"
      : propagationCaution === "high"
        ? "TLE is stale by the registry threshold; treat the propagated position as low-confidence ephemeris context"
        : "TLE epoch missing or invalid; propagation uncertainty cannot be evaluated";
  return { epochMs, assessment, propagationCaution, propagationText };
}

export type LaunchTemporalPhase = "scheduled" | "net-passed" | "unknown" | "invalid";

export interface LaunchTemporalAssessment {
  phase: LaunchTemporalPhase;
  netMs: number | null;
  inSeconds: number | null;
  passedSeconds: number | null;
  text: string;
}

export function assessLaunchSchedule(net: unknown, nowMs: number): LaunchTemporalAssessment {
  const netMs = parseTimestampMs(net);
  if (netMs === null) {
    const phase: LaunchTemporalPhase = net === null || net === undefined || net === "" ? "unknown" : "invalid";
    return {
      phase,
      netMs: null,
      inSeconds: null,
      passedSeconds: null,
      text: phase === "unknown" ? "NET schedule missing" : "NET schedule malformed",
    };
  }
  const delta = Math.floor((netMs - nowMs) / 1000);
  if (delta >= 0) {
    return {
      phase: "scheduled",
      netMs,
      inSeconds: delta,
      passedSeconds: null,
      text: `NET in ${formatDurationCompact(delta)} — scheduled time, not evidence of occurrence`,
    };
  }
  return {
    phase: "net-passed",
    netMs,
    inSeconds: null,
    passedSeconds: -delta,
    text: `NET passed ${formatDurationCompact(-delta)} ago — outcome not inferred`,
  };
}

export type OutageWindowPhase = "possibly-ongoing-at-query-horizon" | "ended" | "window-in-future" | "unknown";

export interface OutageWindowAssessment {
  phase: OutageWindowPhase;
  fromMs: number | null;
  untilMs: number | null;
  endAgeSeconds: number | null;
  text: string;
}

export function assessOutageWindow(input: {
  from?: unknown;
  until?: unknown;
  untilEqualsQueryHorizon?: boolean;
  nowMs: number;
}): OutageWindowAssessment {
  const fromMs = parseTimestampMs(input.from ?? null);
  const untilMs = parseTimestampMs(input.until ?? null);
  if (untilMs === null) {
    return {
      phase: "unknown",
      fromMs,
      untilMs,
      endAgeSeconds: null,
      text: "outage detection-window end missing or invalid — current status unknown",
    };
  }
  const endAgeSeconds = Math.floor((input.nowMs - untilMs) / 1000);
  const horizon = Boolean(input.untilEqualsQueryHorizon);
  if (endAgeSeconds < 0 && !horizon) {
    return {
      phase: "window-in-future",
      fromMs,
      untilMs,
      endAgeSeconds,
      text: `detection window ends in ${formatDurationCompact(-endAgeSeconds)} — future publisher window`,
    };
  }
  if (horizon) {
    return {
      phase: "possibly-ongoing-at-query-horizon",
      fromMs,
      untilMs,
      endAgeSeconds: Math.max(0, endAgeSeconds),
      text: endAgeSeconds <= 0
        ? "detection reached the query horizon — ongoing status beyond the query window is not verified"
        : `detection reached the query horizon ${formatDurationCompact(endAgeSeconds)} ago — not verified as ongoing now`,
    };
  }
  return {
    phase: "ended",
    fromMs,
    untilMs,
    endAgeSeconds: Math.max(0, endAgeSeconds),
    text: `detection window ended ${formatDurationCompact(Math.max(0, endAgeSeconds))} ago — not a current-outage claim`,
  };
}
