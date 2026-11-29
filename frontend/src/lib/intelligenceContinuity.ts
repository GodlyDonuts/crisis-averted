import type { LastKnownGoodCacheProvenance } from "@/lib/lastKnownGoodCacheTypes";
import type { OsintSnapshotRuntime } from "@/lib/osintSnapshotChunks";

/**
 * Operator-facing continuity classification. These modes are intentionally distinct and
 * mutually exclusive at the shell level, while the detailed counts preserve simultaneous
 * conditions (for example cached data plus newly pending replacement chunks).
 */
export type IntelligenceContinuityMode =
  | "live-current"
  | "retained-prior-snapshot"
  | "cached-offline"
  | "pending-chunks"
  | "unavailable-source";

export interface IntelligenceContinuityInput {
  runtime: OsintSnapshotRuntime;
  conflictSource: "live" | "fallback" | null;
  conflictLoading: boolean;
  nowMs?: number;
}

export interface IntelligenceContinuityClassification {
  mode: IntelligenceContinuityMode;
  label: string;
  shortLabel: string;
  tone: "current" | "info" | "warning" | "error";
  summary: string;
  readOnly: true;
  offlineWriteSyncSupported: false;
  pendingChunkCount: number;
  unavailableChunkCount: number;
  retainedChunkCount: number;
  cacheByteProvenance: boolean;
  cacheVerifiedAgainstLivePublication: boolean;
  cacheDisclosure: string | null;
  localReadOnlyActionsNote: string;
  liveActionNote: string;
}

const MODE_LABELS: Record<IntelligenceContinuityMode, { label: string; shortLabel: string; tone: IntelligenceContinuityClassification["tone"] }> = {
  "live-current": { label: "Live current data", shortLabel: "Live current", tone: "current" },
  "retained-prior-snapshot": { label: "Retained prior snapshot", shortLabel: "Retained", tone: "warning" },
  "cached-offline": { label: "Validated cached offline data", shortLabel: "Offline cache", tone: "warning" },
  "pending-chunks": { label: "Pending source chunks", shortLabel: "Pending", tone: "info" },
  "unavailable-source": { label: "Source unavailable", shortLabel: "Unavailable", tone: "error" },
};

/** Exact age formatting for provenance disclosure. Unlike relative "x minutes ago" UI,
 *  this is deterministic to the millisecond for a caller-supplied age. */
export function formatExactAgeMs(ageMs: number): string {
  if (!Number.isFinite(ageMs) || ageMs < 0) return "age unknown";
  const whole = Math.floor(ageMs);
  const hours = Math.floor(whole / 3_600_000);
  const minutes = Math.floor((whole % 3_600_000) / 60_000);
  const seconds = Math.floor((whole % 60_000) / 1000);
  const milliseconds = whole % 1000;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  if (seconds > 0) return `${seconds}.${String(milliseconds).padStart(3, "0")}s`;
  return `${milliseconds}ms`;
}

export function cacheAgeAtMs(cache: LastKnownGoodCacheProvenance, nowMs: number): number | null {
  if (cache.cachedAtMs === null || !Number.isFinite(cache.cachedAtMs)) return cache.cacheAgeMs;
  return Math.max(0, nowMs - cache.cachedAtMs);
}

/** Build the exact provenance sentence required for cache use. It intentionally includes
 *  schema, validation, age, activation time, publication hash, freshness/expiry, storage
 *  limits, and the explicit absence of offline write/sync support. */
export function buildCacheDisclosure(cache: LastKnownGoodCacheProvenance, nowMs: number): string | null {
  if (!cache.publicationSha256 || !cache.cachedAtMs) return null;
  const age = cacheAgeAtMs(cache, nowMs);
  const activatedUtc = new Date(cache.activatedAtMs ?? cache.cachedAtMs).toISOString();
  const freshness = cache.freshUntilMs ? new Date(cache.freshUntilMs).toISOString() : "unknown";
  const expiry = cache.expiresAtMs ? new Date(cache.expiresAtMs).toISOString() : "unknown";
  const validation = cache.integrityValidated && cache.checksumValidated ? "integrity+checksum validated" : "not validated";
  return `validated IndexedDB last-known-good · exact cache age ${age === null ? "unknown" : formatExactAgeMs(age)} at ${new Date(nowMs).toISOString()} · activated ${activatedUtc} · snapshot generated ${cache.snapshotGeneratedAt ?? "unknown"} · publication sha256 ${cache.publicationSha256} · schema ${cache.schemaVersion} · ${validation} · freshness ${cache.freshness} (fresh until ${freshness}, expires ${expiry}) · ${cache.artifactCount} artifacts, ${cache.bytes}/${cache.maxBytes} bytes, ≤${cache.maxGenerations} generations · read-only; no offline write/sync; no secrets or personalized state`;
}

function summarizeMode(mode: IntelligenceContinuityMode, details: {
  pendingChunkCount: number;
  unavailableChunkCount: number;
  conflictSource: "live" | "fallback" | null;
}): string {
  switch (mode) {
    case "live-current":
      return "live publication and live conflict feed are current; cached provenance, if any, was confirmed against the live publication cursor";
    case "cached-offline":
      return `displaying validated cache bytes read-only${details.pendingChunkCount ? ` · ${details.pendingChunkCount} replacement chunks pending` : ""}; live confirmation is unavailable`;
    case "pending-chunks":
      return `source data is still loading — ${details.pendingChunkCount || "some"} chunks pending; empty domains are unknown, not zero coverage`;
    case "retained-prior-snapshot":
      return `prior rows are retained read-only because live refresh/source confirmation is degraded${details.unavailableChunkCount ? ` · ${details.unavailableChunkCount} chunks unavailable` : ""}${details.conflictSource === "fallback" ? " · conflict feed is fallback" : ""}`;
    case "unavailable-source":
      return "no validated live, retained, cached, or fallback intelligence rows are currently usable";
  }
}

export function classifyIntelligenceContinuity({
  runtime,
  conflictSource,
  conflictLoading,
  nowMs = Date.now(),
}: IntelligenceContinuityInput): IntelligenceContinuityClassification {
  const states = Object.values(runtime.chunks).filter((state): state is NonNullable<typeof state> => Boolean(state));
  const pendingChunkCount = states.filter((state) => state.status === "pending" || state.status === "loading").length;
  const unavailableChunkCount = states.filter((state) => state.status === "error").length;
  const retainedChunkCount = states.filter((state) => state.status === "degraded" || state.retainedFromPrevious).length;
  const usableChunkCount = runtime.usableChunkCount;
  const loadingPhase = runtime.phase === "manifest-loading" || runtime.phase === "critical-loading" || runtime.phase === "background-loading";
  const cacheProvenance = runtime.cache ?? null;
  const cacheDisclosure = cacheProvenance ? buildCacheDisclosure(cacheProvenance, nowMs) : null;
  const cacheByteProvenance = Boolean(cacheProvenance?.used && (runtime.dataOrigin === "offline-cache" || runtime.dataOrigin === "mixed"));
  const cacheVerifiedAgainstLivePublication = Boolean(
    cacheByteProvenance
    && cacheProvenance?.verifiedAgainstLivePublicationAtMs
    && cacheProvenance?.publicationSha256
    && runtime.snapshotFetchedAt === cacheProvenance?.snapshotGeneratedAt,
  );
  const everyChunkLoaded = runtime.totalChunkCount > 0
    && states.length >= runtime.totalChunkCount
    && states.every((state) => state.status === "loaded");
  const publicationHealthy = runtime.complete
    && everyChunkLoaded
    && !runtime.error
    && runtime.integrity !== "failed";

  let mode: IntelligenceContinuityMode;
  if (usableChunkCount === 0) {
    mode = pendingChunkCount > 0 || loadingPhase || conflictLoading ? "pending-chunks" : "unavailable-source";
  } else if (cacheByteProvenance && !cacheVerifiedAgainstLivePublication) {
    mode = "cached-offline";
  } else if (pendingChunkCount > 0 || loadingPhase || conflictLoading) {
    mode = "pending-chunks";
  } else if (publicationHealthy && conflictSource === "live") {
    mode = "live-current";
  } else {
    mode = "retained-prior-snapshot";
  }

  const labels = MODE_LABELS[mode];
  return {
    mode,
    label: labels.label,
    shortLabel: labels.shortLabel,
    tone: labels.tone,
    summary: summarizeMode(mode, { pendingChunkCount, unavailableChunkCount, conflictSource }),
    readOnly: true,
    offlineWriteSyncSupported: false,
    pendingChunkCount,
    unavailableChunkCount,
    retainedChunkCount,
    cacheByteProvenance,
    cacheVerifiedAgainstLivePublication,
    cacheDisclosure: cacheByteProvenance || cacheProvenance?.status === "ready" || cacheProvenance?.status === "used" ? cacheDisclosure : null,
    localReadOnlyActionsNote: "Permalinks, analyst exports, correlation inspection, filtering, and playback remain available as local read-only operations over exactly the disclosed data provenance.",
    liveActionNote: mode === "live-current"
      ? "Manual refresh and external source links use live network access; no action in this shell performs offline writes or synchronization."
      : "Live refresh, publisher links, and any action requiring current-source confirmation need connectivity. They are annotations/requests only — offline write and sync are not supported.",
  };
}
