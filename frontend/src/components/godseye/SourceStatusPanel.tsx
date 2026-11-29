"use client";

import { Activity, AlertTriangle, Database, X } from "lucide-react";
import type { IncidentCorrelationStats, NvdConfiguration, NvdCvssMetric, OsintSnapshot } from "@/types/conflict";
import { formatRelativeTime } from "@/lib/conflictData";
import { assetPath } from "@/lib/assets";
import { useGlobeRenderStatus } from "@/hooks/useGlobeRenderStatus";
import type { GlobeRenderStatusStore } from "@/lib/globeRendering";
import type { OsintChunkDomain, OsintSnapshotRuntime } from "@/lib/osintSnapshotChunks";
import { formatAgeCompact } from "@/lib/freshness";
import type { LayerFreshnessStatusMap } from "@/lib/snapshotFreshness";
import { cacheAgeAtMs, formatExactAgeMs, type IntelligenceContinuityClassification } from "@/lib/intelligenceContinuity";

interface SourceStatusPanelProps {
  snapshot: OsintSnapshot;
  snapshotRuntime?: OsintSnapshotRuntime;
  conflictSource: "live" | "fallback" | null;
  conflictError: string | null;
  lastUpdated: number | null;
  correlation?: IncidentCorrelationStats | null;
  layerFreshness?: LayerFreshnessStatusMap | null;
  continuity?: IntelligenceContinuityClassification | null;
  continuityNowMs?: number | null;
  onRetrySnapshot?: () => void;
  onCancelSnapshotRetry?: () => void;
  renderStatusStore: GlobeRenderStatusStore;
  reducedEffects: boolean;
  onReducedEffectsChange: (enabled: boolean) => void;
  onClose: () => void;
}


function newestAge(values: Array<string | null | undefined>): string {
  const newest = values.reduce((latest, value) => {
    const time = value ? Date.parse(value) : 0;
    return Number.isFinite(time) && time > latest ? time : latest;
  }, 0);
  return newest ? formatRelativeTime(newest) : "no timestamps";
}

const CVSS_VERSION_RANK: Record<NvdCvssMetric["metricSet"], number> = {
  cvssMetricV40: 4,
  cvssMetricV31: 3,
  cvssMetricV30: 2,
  cvssMetricV2: 1,
};

const CVSS_VERSION_LABEL: Record<NvdCvssMetric["metricSet"], string> = {
  cvssMetricV40: "4.0",
  cvssMetricV31: "3.1",
  cvssMetricV30: "3.0",
  cvssMetricV2: "2.0",
};

function selectDisplayCvssMetric(metrics: NvdCvssMetric[] | undefined): NvdCvssMetric | null {
  if (!metrics?.length) return null;
  return metrics.slice().sort((a, b) => {
    const primaryDelta = Number(b.type === "Primary") - Number(a.type === "Primary");
    if (primaryDelta !== 0) return primaryDelta;
    const versionDelta = CVSS_VERSION_RANK[b.metricSet] - CVSS_VERSION_RANK[a.metricSet];
    if (versionDelta !== 0) return versionDelta;
    return (b.baseScore ?? -1) - (a.baseScore ?? -1);
  })[0] ?? null;
}

function collectCpeCriteria(configurations: NvdConfiguration[] | undefined, cap = 3): string[] {
  const criteria: string[] = [];
  const visit = (node: NvdConfiguration["nodes"][number]) => {
    for (const match of node.cpeMatch) {
      if (criteria.length < cap) criteria.push(match.criteria);
    }
    node.nodes.forEach(visit);
  };
  for (const configuration of configurations ?? []) {
    configuration.nodes.forEach(visit);
  }
  return criteria;
}

function countCpeMatches(configurations: NvdConfiguration[] | undefined): number {
  const countNode = (node: NvdConfiguration["nodes"][number]): number => node.cpeMatch.length + node.nodes.reduce((sum, child) => sum + countNode(child), 0);
  return (configurations ?? []).reduce((sum, configuration) => sum + configuration.nodes.reduce((nodeSum, node) => nodeSum + countNode(node), 0), 0);
}

function urlHostname(url: string): string {
  try { return new URL(url).hostname; } catch { return "reference"; }
}

function apiAge(value: string | null): string {
  return value ? formatRelativeTime(Date.parse(value)) : "no live retrieval";
}

function formatLedgerAge(seconds: number | null): string {
  return formatAgeCompact(seconds);
}

function unifiedVerificationSummary(summary: NonNullable<IncidentCorrelationStats["verificationAssessment"]>): string {
  const ordered = ["corroborated", "confirmed-authoritative", "single-source", "unconfirmed", "inferred", "contested", "corrected", "retracted", "unknown"] as const;
  const text = ordered
    .map((state) => [state, summary.stateCounts[state] ?? 0] as const)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${count} ${state}`)
    .join(" · ");
  return text || "no assessed incidents";
}

function Row({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/7 px-3 py-2 last:border-b-0">
      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/34">{label}</span>
      <span className={`text-right font-mono text-[11px] ${warn ? "text-amber-100/78" : "text-white/72"}`}>{value}</span>
    </div>
  );
}

export function SourceStatusPanel({ snapshot, snapshotRuntime, conflictSource, conflictError, lastUpdated, correlation, layerFreshness = null, continuity = null, continuityNowMs = null, onRetrySnapshot, onCancelSnapshotRetry, renderStatusStore, reducedEffects, onReducedEffectsChange, onClose }: SourceStatusPanelProps) {
  const renderStatus = useGlobeRenderStatus(renderStatusStore);
  const layerText = (key: keyof LayerFreshnessStatusMap, fallback: string): { value: string; warn: boolean } => {
    const status = layerFreshness?.[key];
    if (!status) return { value: fallback, warn: false };
    return {
      value: `${fallback} · ${status.text}`,
      warn: ["aging", "stale", "expired", "preserved", "fallback", "degraded", "missing"].includes(status.tone),
    };
  };
  const chunkValue = (domain: OsintChunkDomain, loadedValue: string): { value: string; warn: boolean } => {
    const state = snapshotRuntime?.chunks[domain];
    if (!state) return { value: loadedValue, warn: false };
    if (state.status === "pending" || state.status === "loading") return { value: "chunk loading — no coverage claim", warn: false };
    if (state.status === "error") return { value: "chunk unavailable — not zero coverage", warn: true };
    if (state.status === "degraded") return { value: `${loadedValue} · retained stale`, warn: true };
    return { value: loadedValue, warn: state.stale };
  };
  const snapshotAge = snapshot.fetchedAt ? formatRelativeTime(Date.parse(snapshot.fetchedAt)) : "not loaded";
  const outageMeta = snapshot.internetOutageMeta;
  const outageWindowEnd = outageMeta?.queryWindow.until ? formatRelativeTime(outageMeta.queryWindow.until * 1000) : "unknown";
  const outageValue = outageMeta
    ? `${snapshot.internetOutages.length} mapped/${outageMeta.fetchedEventCount} fetched · ${outageMeta.status}`
    : `${snapshot.internetOutages.length} mapped · metadata unavailable`;
  const ucdpMeta = snapshot.ucdpMeta;
  const ucdpValue = ucdpMeta
    ? ucdpMeta.status === "ok"
      ? `${ucdpMeta.mergedEventCount} merged/${ucdpMeta.fetchedEventCount} fetched · ok`
      : ucdpMeta.preservedPriorEventCount > 0
        ? `${ucdpMeta.preservedPriorEventCount} preserved · ${ucdpMeta.status}`
        : ucdpMeta.status
    : "metadata unavailable";
  const gdeltGeoMeta = snapshot.gdeltGeoMeta;
  const gdeltGeoValue = gdeltGeoMeta
    ? gdeltGeoMeta.status === "ok"
      ? `${gdeltGeoMeta.ingestedMentionCount} mapped/${gdeltGeoMeta.conflictThemeRowCount} conflict rows · ok`
      : gdeltGeoMeta.status === "preserved"
        ? `${snapshot.gdeltGeoNews.length} preserved · ${gdeltGeoMeta.status}`
        : gdeltGeoMeta.status
    : `${snapshot.gdeltGeoNews.length} mapped · metadata unavailable`;
  const reliefwebMeta = snapshot.reliefwebMeta;
  const reliefwebValue = reliefwebMeta
    ? `${snapshot.reliefwebRecords.length} records · ${reliefwebMeta.coordinateAttachedCount} centroid · ${reliefwebMeta.status}${reliefwebMeta.appnameConfigured ? "" : " · appname absent"}`
    : `${snapshot.reliefwebRecords.length} records · metadata unavailable`;
  const cyberMeta = snapshot.cyberVulnerabilityMeta;
  const cyberValue = cyberMeta
    ? `${snapshot.cyberVulnerabilities.length} KEV · NVD ${cyberMeta.nvd.enrichedCveCount}/${cyberMeta.nvd.requestedCveCount} · ${cyberMeta.status}`
    : `${snapshot.cyberVulnerabilities.length} · metadata unavailable`;
  const epssValue = cyberMeta
    ? `${cyberMeta.epss.enrichedCveCount}/${cyberMeta.epss.requestedCveCount} scored · ${cyberMeta.epss.status}`
    : "metadata unavailable";
  const governance = snapshot.provenanceLedger ?? null;
  const governanceValue = governance
    ? `${governance.summary.involvedSourceCount} sources · ${governance.summary.unknownLicenseCount} unknown license · ${governance.summary.highRiskSourceCount} high-review`
    : "ledger unavailable";
  const accessValue = governance
    ? `${governance.summary.keyedSourceCount} credential-capable · ${governance.summary.staleOrPreservedCollectionCount} stale/preserved collections`
    : "ledger unavailable";
  const cache = snapshotRuntime?.cache ?? null;
  const continuityNow = continuityNowMs ?? snapshotRuntime?.lastCompletedAt ?? snapshotRuntime?.lastCheckedAt ?? 0;
  const exactCacheAge = cache ? cacheAgeAtMs(cache, continuityNow) : null;
  const retryStatus = snapshotRuntime?.retry ?? null;
  return (
    <aside className="godseye-panel godseye-scrollbar pointer-events-auto absolute right-4 top-[4.5rem] z-50 hidden max-h-[calc(100vh-5.5rem)] w-[360px] overflow-y-auto xl:block">
      <div className="flex items-center justify-between border-b border-white/8 px-4 py-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-amber-100/60" />
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/36">Public intelligence lattice</p>
            <h2 className="mt-0.5 text-sm font-semibold text-white/90">Source status</h2>
          </div>
        </div>
        <button type="button" onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-sm border border-white/10 text-white/42 hover:text-white" aria-label="Close source status">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="px-2 py-2">
        {continuity ? <Row label="Continuity mode" value={`${continuity.label} · read-only`} warn={continuity.mode !== "live-current"} /> : null}
        <Row label="Conflict feeds" value={conflictSource === "live" ? `Live · ${lastUpdated ? formatRelativeTime(lastUpdated) : "syncing"}` : "Retained/fallback rows"} warn={conflictSource !== "live"} />
        {cache?.publicationSha256 ? (
          <>
            <Row label="Offline cache age" value={`${exactCacheAge === null ? "unknown" : formatExactAgeMs(exactCacheAge)} · ${cache.freshness}`} warn={cache.freshness !== "fresh" || continuity?.mode === "cached-offline"} />
            <Row label="Offline cache origin" value={`IndexedDB ${cache.integrityValidated && cache.checksumValidated ? "hash+checksum validated" : "validation incomplete"} · ${cache.used ? "bytes in use" : "ready"}`} warn={!cache.integrityValidated} />
          </>
        ) : <Row label="Offline cache" value={cache?.status === "checking" ? "checking IndexedDB" : cache?.status === "unavailable" ? "IndexedDB unavailable" : "no validated generation"} warn={cache?.status !== "checking"} />}
        <Row label="Snapshot age" value={snapshotAge} />
        <Row label="Military aircraft" value={layerText("aircraft", chunkValue("transport-aviation", String(snapshot.militaryAircraft.length)).value).value} warn={layerText("aircraft", "").warn || chunkValue("transport-aviation", "").warn} />
        <Row label="Civil aviation tracks" value={layerText("civilAviation", chunkValue("transport-aviation", `${snapshot.aircraft.length} · newest ${newestAge(snapshot.aircraft.map((item) => item.lastContact))}`).value).value} warn={layerText("civilAviation", "").warn || chunkValue("transport-aviation", "").warn} />
        <Row label="AIS vessels" value={layerText("maritime", chunkValue("maritime", `${snapshot.vessels.length} · newest ${newestAge(snapshot.vessels.map((item) => item.timestamp))}`).value).value} warn={layerText("maritime", "").warn || chunkValue("maritime", "").warn} />
        <Row label="Tracked satellites" value={layerText("orbitalAssets", chunkValue("orbital", String(snapshot.satellites.length)).value).value} warn={layerText("orbitalAssets", "").warn || chunkValue("orbital", "").warn} />
        <Row label="News articles" value={chunkValue("media-context", String(snapshot.news.length)).value} warn={chunkValue("media-context", "").warn} />
        <Row label="Launch pads" value={chunkValue("orbital", String(snapshot.launches.length)).value} warn={chunkValue("orbital", "").warn} />
        <Row label="Natural events" value={chunkValue("environmental", String(snapshot.naturalEvents.length)).value} warn={chunkValue("environmental", "").warn} />
        <Row label="GPS interference cells" value={chunkValue("media-context", String(snapshot.gpsInterference.length)).value} warn={chunkValue("media-context", "").warn} />
        <Row label="IODA outage detections" value={chunkValue("connectivity", outageValue).value} warn={outageMeta?.status !== "ok" || chunkValue("connectivity", "").warn} />
        <Row label="IODA query window" value={`${outageMeta ? `${Math.round(outageMeta.queryWindow.lookbackSeconds / 3600)}h ending ${outageWindowEnd}` : "not loaded"}`} />
        <Row label="Map of Wars records" value={chunkValue("conflict", String(snapshot.mapOfWarsEvents.length)).value} warn={chunkValue("conflict", "").warn} />
        {correlation ? (
          <>
            <Row
              label="Canonical incidents"
              value={`${correlation.incidentCount} from ${correlation.inputRecordCount} records · ${correlation.multiMemberClusterCount} evidence clusters`}
            />
            <Row
              label="Correlation confidence"
              value={`${correlation.corroboratedClusterCount} corroborated · ${correlation.inferredClusterCount} inferred · ${correlation.contestedClusterCount} contested`}
              warn={correlation.contestedClusterCount > 0}
            />
            {correlation.verificationAssessment ? (
              <Row
                label="Unified verification"
                value={`${unifiedVerificationSummary(correlation.verificationAssessment)} · ${correlation.verificationAssessment.taxonomyVersion}`}
                warn={correlation.verificationAssessment.stateCounts.contested > 0 || correlation.verificationAssessment.stateCounts.retracted > 0}
              />
            ) : null}
            <Row
              label="Correlation integrity"
              value={`${correlation.correlatedEvidenceRecordCount} reports retained as evidence · ${correlation.exactDuplicateRecordCount} exact re-ingestions · ${correlation.elapsedMs} ms`}
            />
          </>
        ) : null}
        <Row label="GDELT geo news" value={chunkValue("media-context", gdeltGeoValue).value} warn={gdeltGeoMeta?.status !== "ok" || chunkValue("media-context", "").warn} />
        <Row label="GDELT geo omissions" value={gdeltGeoMeta ? `${gdeltGeoMeta.omittedMentionCount} accounted · ${gdeltGeoMeta.uniqueArticleCount} articles/${gdeltGeoMeta.uniqueLocationCount} locations` : "not loaded"} />
        <Row label="ReliefWeb humanitarian" value={chunkValue("humanitarian", reliefwebValue).value} warn={reliefwebMeta?.status !== "ok" || chunkValue("humanitarian", "").warn} />
        <Row label="ReliefWeb provenance" value={reliefwebMeta ? `${reliefwebMeta.omittedRecordCount} record omissions · ${reliefwebMeta.recordsWithoutCoordinates} no-centroid · narrative excluded` : "not loaded"} warn={Boolean(reliefwebMeta && reliefwebMeta.recordsWithoutCoordinates > 0)} />
        <Row label="UCDP official events" value={chunkValue("conflict", ucdpValue).value} warn={ucdpMeta?.status !== "ok" || chunkValue("conflict", "").warn} />
        <Row label="UCDP release" value={ucdpMeta ? `${ucdpMeta.version} · ${ucdpMeta.datasetRelease}` : "not loaded"} />
        <Row label="Known exploited CVEs" value={chunkValue("cyber", cyberValue).value} warn={cyberMeta?.status !== "ok" || chunkValue("cyber", "").warn} />
        <Row label="EPSS scoring" value={chunkValue("cyber", epssValue).value} warn={cyberMeta?.epss.status !== "ok" || chunkValue("cyber", "").warn} />
        <Row label="Webcam metadata" value={chunkValue("media-context", snapshot.webcams.length > 0 ? String(snapshot.webcams.length) : "key not configured").value} warn={(snapshot.webcams.length === 0 && snapshotRuntime?.chunks["media-context"]?.status === "loaded") || chunkValue("media-context", "").warn} />
        <Row label="License/provenance audit" value={governanceValue} warn={!governance || governance.summary.unknownLicenseCount > 0 || governance.summary.highRiskSourceCount > 0} />
        <Row label="Access/staleness modes" value={accessValue} warn={!governance || governance.summary.staleOrPreservedCollectionCount > 0} />
      </div>

      {continuity || cache?.publicationSha256 ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <span>Offline continuity · read-only</span>
            <span className={continuity?.mode === "live-current" ? "text-emerald-100/58" : "text-amber-100/64"}>{continuity?.shortLabel ?? "cache"}</span>
          </div>
          {continuity ? <p className="mt-2 text-[11px] leading-relaxed text-white/54">{continuity.summary}. {continuity.liveActionNote}</p> : null}
          {cache?.publicationSha256 ? (
            <div className="mt-2 space-y-1 font-mono text-[9px] uppercase leading-relaxed tracking-[0.08em] text-white/38">
              <div>exact age {exactCacheAge === null ? "unknown" : formatExactAgeMs(exactCacheAge)} as of {new Date(continuityNow).toISOString()}</div>
              <div>activated {cache.activatedAtMs ? new Date(cache.activatedAtMs).toISOString() : "unknown"} · snapshot {cache.snapshotGeneratedAt ?? "unknown"}</div>
              <div className="break-all">publication {cache.publicationSha256}</div>
              <div>{cache.artifactCount} artifacts · {Math.round(cache.bytes / 1024)} KB used / {Math.round(cache.maxBytes / (1024 * 1024))} MB budget · ≤{cache.maxArtifactBytes ? Math.round(cache.maxArtifactBytes / (1024 * 1024)) : "?"} MB/artifact · {cache.generationCount}/{cache.maxGenerations} generations</div>
              <div>fresh until {cache.freshUntilMs ? new Date(cache.freshUntilMs).toISOString() : "unknown"} · expires {cache.expiresAtMs ? new Date(cache.expiresAtMs).toISOString() : "unknown"}</div>
              <div>schema {cache.schemaVersion} · migration {cache.migration.performed ? "performed" : "not needed"} · eviction {cache.eviction.evictedGenerationCount} generations/{cache.eviction.evictedArtifactCount} artifacts</div>
              {cache.verifiedAgainstLivePublicationAtMs ? <div>live cursor confirmed {new Date(cache.verifiedAgainstLivePublicationAtMs).toISOString()}</div> : null}
              {cache.issues.length > 0 ? <div className="text-amber-100/54">issues: {cache.issues.slice(0, 3).join(" · ")}</div> : null}
              {cache.writeError ? <div className="text-red-100/58">write error: {cache.writeError}</div> : null}
            </div>
          ) : null}
          <p className="mt-2 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.1em] text-white/28">
            Cache contains only validated static public OSINT artifacts — never secrets, credentials, queries, watch rules, or personalized state. Offline write/sync is not supported.
          </p>
          {(onRetrySnapshot || onCancelSnapshotRetry) && retryStatus ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {onRetrySnapshot ? <button type="button" onClick={onRetrySnapshot} className="rounded-sm border border-cyan-200/20 bg-cyan-300/[0.055] px-2 py-1 font-mono text-[9px] uppercase tracking-[0.11em] text-cyan-100/70 hover:text-cyan-50">manual bounded retry</button> : null}
              {onCancelSnapshotRetry ? <button type="button" onClick={onCancelSnapshotRetry} disabled={retryStatus.status !== "waiting" && retryStatus.status !== "in-flight"} className="rounded-sm border border-white/10 bg-white/[0.025] px-2 py-1 font-mono text-[9px] uppercase tracking-[0.11em] text-white/44 disabled:opacity-35">cancel retry</button> : null}
              <span className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-white/30">
                {retryStatus.status}{retryStatus.nextRunAtMs ? ` · next ${new Date(retryStatus.nextRunAtMs).toISOString()}` : ""}{retryStatus.lastError ? ` · ${retryStatus.lastError}` : ""}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {snapshotRuntime && snapshotRuntime.totalChunkCount > 0 ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <span>Domain chunk loading</span>
            <span className="text-white/54">{snapshotRuntime.usableChunkCount}/{snapshotRuntime.totalChunkCount} usable</span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {Object.values(snapshotRuntime.chunks).map((chunk) => (
              <div key={chunk.id} className={`rounded-sm border px-1.5 py-1 font-mono text-[8.5px] uppercase tracking-[0.08em] ${chunk.status === "loaded" ? chunk.stale ? "border-amber-200/18 bg-amber-300/[0.045] text-amber-100/66" : "border-emerald-200/16 bg-emerald-300/[0.04] text-emerald-100/64" : chunk.status === "error" || chunk.status === "degraded" ? "border-red-300/20 bg-red-400/[0.06] text-red-100/70" : "border-white/8 bg-white/[0.025] text-white/34"}`} title={chunk.error ?? `${chunk.title}: ${chunk.status}; pending chunks make no coverage claim`}>
                {chunk.id.replace("-", " ")} · {chunk.status === "degraded" ? "stale" : chunk.status}
              </div>
            ))}
          </div>
          <p className="mt-2 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.1em] text-white/26">
            Pending/unavailable chunks are never represented as zero coverage. Degraded rows are prior retained data and are marked stale. Integrity: {snapshotRuntime.integrity}.
          </p>
        </div>
      ) : null}

      {layerFreshness ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> Layer freshness semantics
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {Object.values(layerFreshness).map((status) => (
              <div key={status.key} className={`rounded-sm border px-1.5 py-1 font-mono text-[8.5px] uppercase tracking-[0.07em] ${["stale", "expired", "preserved", "fallback", "degraded", "missing"].includes(status.tone) ? "border-amber-200/18 bg-amber-300/[0.045] text-amber-100/66" : status.tone === "aging" ? "border-white/10 bg-white/[0.035] text-white/50" : "border-emerald-200/14 bg-emerald-300/[0.028] text-emerald-100/54"}`} title={status.title}>
                {status.label} · {status.text}
              </div>
            ))}
          </div>
          <p className="mt-2 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.1em] text-white/26">
            Event time, row/contact time, retrieval time, and render/propagation time are distinct. Unknown timestamps remain unknown; expired transport positions are withheld only under explicit domain lifetimes and counted below.
          </p>
        </div>
      ) : null}

      {governance ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> Source governance ledger
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/54">
            Registry {governance.registryVersion}; every emitted collection is tied to machine-readable owner, endpoint, authentication/browser mode, license/terms evidence, attribution, redistribution risk, cadence, retention, connector version, and confidence characteristics. Unknown or restricted entries are review findings, not claims of legal compliance.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[9px] uppercase tracking-[0.12em]">
            <a href={assetPath("/data/source-registry.json")} target="_blank" rel="noreferrer" className="text-cyan-100/44 underline decoration-cyan-100/20 underline-offset-2 hover:text-cyan-100/72">machine registry</a>
            <a href={assetPath("/data/provenance-ledger.json")} target="_blank" rel="noreferrer" className="text-cyan-100/44 underline decoration-cyan-100/20 underline-offset-2 hover:text-cyan-100/72">full provenance ledger</a>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono text-[9px] uppercase tracking-[0.1em]">
            <div className="rounded-sm border border-white/8 bg-white/[0.025] px-2 py-1.5 text-white/48">{governance.summary.unknownLicenseCount}<span className="block text-white/28">unknown license</span></div>
            <div className="rounded-sm border border-amber-200/15 bg-amber-300/[0.04] px-2 py-1.5 text-amber-100/65">{governance.summary.reviewRequiredSourceCount}<span className="block text-amber-100/35">review sources</span></div>
            <div className="rounded-sm border border-cyan-200/15 bg-cyan-300/[0.035] px-2 py-1.5 text-cyan-100/62">{governance.summary.keyedSourceCount}<span className="block text-cyan-100/32">credential-capable</span></div>
          </div>
          <details className="mt-2 rounded-sm border border-white/8 bg-white/[0.025] px-2 py-1.5">
            <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-white/38 hover:text-white/62">Collection provenance, freshness, and access modes</summary>
            <div className="mt-2 space-y-2">
              {Object.values(governance.collections).map((collection) => (
                <div key={collection.collection} className="border-l border-white/8 pl-2 text-[10px] leading-relaxed text-white/48">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-white/66">{collection.collection}</span>
                    <span className="text-white/32">{collection.recordCount} rows</span>
                    <span className={collection.freshness.state === "current" ? "text-emerald-100/58" : "text-amber-100/68"}>{collection.freshness.state}{collection.freshness.ageSeconds !== null ? ` · ${formatLedgerAge(collection.freshness.ageSeconds)}` : ""}</span>
                    {collection.dataVintage.newestRecordTimestamp ? <span className="text-white/30">record newest {apiAge(collection.dataVintage.newestRecordTimestamp)}</span> : <span className="text-white/24">no trustworthy row time</span>}
                  </div>
                  <div className="mt-1 space-y-1">
                    {collection.sources.map((source) => (
                      <div key={`${collection.collection}-${source.sourceId}`} className="rounded-sm bg-white/[0.018] px-1.5 py-1">
                        <span className="font-mono text-white/58">{source.displayName}</span>
                        <span className="text-white/30"> · {source.retrieval.status} · {source.browserMode}/{source.authenticationMode} · license {source.license.status} · redistribution {source.redistribution.publicStaticRisk}</span>
                        <div className="text-white/34">{source.attribution.text}</div>
                        {source.license.termsUrl ? <a href={source.license.termsUrl} target="_blank" rel="noreferrer" className="font-mono text-[9px] uppercase tracking-[0.1em] text-cyan-100/42 underline decoration-cyan-100/20 underline-offset-2 hover:text-cyan-100/70">terms/evidence</a> : <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-amber-100/42">terms unknown</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      ) : null}

      <div className="border-t border-white/8 px-4 py-3">
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
          <Activity className="h-3.5 w-3.5" /> Cyber exploitation watch
        </div>
        <div className="mt-2 space-y-2">
          {snapshot.cyberVulnerabilities.slice(0, 3).map((item) => {
            const metric = selectDisplayCvssMetric(item.nvd?.metrics);
            const description = item.nvd?.descriptions.find((entry) => entry.lang === "en") ?? item.nvd?.descriptions[0] ?? null;
            const cweIds = [...new Set((item.nvd?.weaknesses ?? []).map((weakness) => weakness.id))].slice(0, 4);
            const cpeSamples = collectCpeCriteria(item.nvd?.configurations, 2);
            const cpeCount = countCpeMatches(item.nvd?.configurations);
            const omittedEvidence = item.nvd ? [
              item.nvd.truncation.referencesOmitted > 0 ? `+${item.nvd.truncation.referencesOmitted} refs` : null,
              item.nvd.truncation.cpeMatchesOmitted > 0 ? `+${item.nvd.truncation.cpeMatchesOmitted} CPEs` : null,
              item.nvd.truncation.configurationsOmitted > 0 ? `+${item.nvd.truncation.configurationsOmitted} configs` : null,
            ].filter(Boolean).join(" · ") : "";
            return (
              <div key={item.cveId} className="rounded-sm border border-white/7 bg-white/[0.018] px-2 py-1.5 text-[11px] leading-snug text-white/58">
                <div>
                  <span className="font-mono text-amber-100/70">{item.cveId}</span> · {item.vendor || "vendor not supplied"} {item.product || ""} · KEV {item.dateAdded || "date unavailable"}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {metric ? (
                    <span className="rounded-sm border border-red-200/15 bg-red-300/[0.055] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-red-100/70">
                      CVSS {CVSS_VERSION_LABEL[metric.metricSet]} {metric.baseScore?.toFixed(1) ?? "score n/a"}{metric.baseSeverity ? ` ${metric.baseSeverity}` : ""}
                    </span>
                  ) : <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-white/28">NVD metrics not supplied</span>}
                  {item.epss ? (
                    <span className="rounded-sm border border-cyan-200/15 bg-cyan-300/[0.045] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-cyan-100/68">
                      EPSS {(item.epss.score * 100).toFixed(1)}% · p{Math.round(item.epss.percentile * 100)}
                    </span>
                  ) : <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-white/28">EPSS not supplied</span>}
                  {cweIds.map((cwe) => <span key={cwe} className="rounded-sm border border-white/10 px-1.5 py-0.5 font-mono text-[9px] text-white/44">{cwe}</span>)}
                </div>
                {item.nvd ? (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.13em] text-white/38 hover:text-white/62">
                      NVD evidence · retrieved {apiAge(item.nvd.retrievedAt)}
                    </summary>
                    <div className="mt-1.5 space-y-1.5 border-l border-white/8 pl-2">
                      {description ? <p className="leading-relaxed text-white/52">{description.value}</p> : <p className="text-white/34">NVD supplied no English or alternate-language description in the retained evidence.</p>}
                      {metric?.vectorString ? <p className="break-all font-mono text-[9px] leading-relaxed text-white/36">{metric.vectorString}</p> : null}
                      <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-white/30">
                        Published {item.nvd.published ? apiAge(item.nvd.published) : "not supplied"} · modified {item.nvd.lastModified ? apiAge(item.nvd.lastModified) : "not supplied"} · {cpeCount} bounded CPE matches
                      </p>
                      {item.nvd.references.length > 0 ? (
                        <div className="flex flex-wrap gap-x-2 gap-y-1">
                          {item.nvd.references.slice(0, 2).map((reference) => (
                            <a key={reference.url} href={reference.url} target="_blank" rel="noreferrer" className="font-mono text-[9px] uppercase tracking-[0.1em] text-cyan-100/46 underline decoration-cyan-100/20 underline-offset-2 hover:text-cyan-100/75">
                              {urlHostname(reference.url)}
                            </a>
                          ))}
                        </div>
                      ) : null}
                      {cpeSamples.map((cpe, index) => <p key={`${cpe}-${index}`} className="break-all font-mono text-[9px] text-white/28">{cpe}</p>)}
                      {omittedEvidence ? <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-amber-100/40">Bounded omissions: {omittedEvidence}</p> : null}
                    </div>
                  </details>
                ) : <p className="mt-1 text-[10px] text-white/34">No authoritative NVD evidence retained for this CVE; absence is explicit, not zero risk.</p>}
              </div>
            );
          })}
          {snapshot.cyberVulnerabilities.length === 0 && <p className="text-[11px] text-white/34">CISA KEV collection unavailable.</p>}
          {cyberMeta ? (
            <details className="rounded-sm border border-white/8 bg-white/[0.025] px-2 py-1.5">
              <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-white/38 hover:text-white/62">Cyber provenance, cache, omissions</summary>
              <div className="mt-2 space-y-1.5 text-[10px] leading-relaxed text-white/48">
                <p>
                  KEV catalog {cyberMeta.kev.catalogVersion || "version not supplied"} retrieved {apiAge(cyberMeta.kev.retrievedAt)}; {cyberMeta.kev.selectedRecordCount}/{cyberMeta.kev.validRecordCount} valid records selected with {cyberMeta.kev.omittedRecordCount} bounded omissions ({cyberMeta.kev.omittedByReason.selectionCap} selection cap, {cyberMeta.kev.omittedByReason.invalidRecord} invalid, {cyberMeta.kev.omittedByReason.duplicateCveId} duplicates).
                </p>
                <p>
                  NVD CVE 2.0 uses cveIds batches at serial concurrency 1 with a {Math.round(cyberMeta.nvd.configuredMinRequestIntervalMs / 100) / 10}s minimum inter-request gap; API key configured: {cyberMeta.nvd.apiKeyConfigured ? "yes (secret never serialized)" : "no"}. Requests {cyberMeta.nvd.successfulRequestCount}/{cyberMeta.nvd.requestAttemptCount} successful, {cyberMeta.nvd.retryCount} retries, {cyberMeta.nvd.throttledResponseCount} throttled responses. Cache: {cyberMeta.nvd.freshCacheHitCount} fresh hits, {cyberMeta.nvd.negativeCacheHitCount} negative hits, {cyberMeta.nvd.staleCacheHitCount} stale fallbacks, {cyberMeta.nvd.priorSnapshotHitCount} prior-snapshot fallbacks; live retrieval {apiAge(cyberMeta.nvd.retrievedAt)}. NVD omissions: {cyberMeta.nvd.omittedByReason.missingNvdRecord} missing, {cyberMeta.nvd.omittedByReason.invalidNvdRecord} invalid, {cyberMeta.nvd.omittedByReason.requestFailed} request failures, {cyberMeta.nvd.omittedByReason.notAttempted} not attempted.
                </p>
                <p>
                  EPSS is FIRST&apos;s probability estimate, not exploitation evidence: {cyberMeta.epss.enrichedCveCount}/{cyberMeta.epss.requestedCveCount} scored, {cyberMeta.epss.omittedCveCount} omissions ({cyberMeta.epss.omittedByReason.missingEpssRecord} missing, {cyberMeta.epss.omittedByReason.invalidEpssRecord} invalid, {cyberMeta.epss.omittedByReason.requestFailed} request failures, {cyberMeta.epss.omittedByReason.notAttempted} not attempted). Cache file status {cyberMeta.cache.status}; original retrieval timestamps are preserved whenever cached or prior evidence is used.
                </p>
              </div>
            </details>
          ) : null}
        </div>
      </div>

      {outageMeta ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> IODA outage evidence
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/54">
            Unix window {outageMeta.queryWindow.from}–{outageMeta.queryWindow.until}; {outageMeta.countryEventCount} country and {outageMeta.regionEventCount} region records fetched, {outageMeta.omittedEventCount} omitted when not defensibly geolocatable. Coordinates are coarse Natural Earth reference placements, not outage origins or footprints.
            {outageMeta.status === "preserved" ? " Current ingest degraded; prior build-time snapshot retained." : ""}
          </p>
        </div>
      ) : null}

      {gdeltGeoMeta ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> GDELT geolocated conflict news
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/54">
            {gdeltGeoMeta.slotsIngested.length} fifteen-minute GKG slots ingested ({gdeltGeoMeta.rowsScanned.toLocaleString()} rows scanned), {gdeltGeoMeta.ingestedMentionCount} mentions mapped across {gdeltGeoMeta.uniqueLocationCount} locations and {gdeltGeoMeta.uniqueArticleCount} articles. Omissions accounted: {gdeltGeoMeta.omittedByReason.notProximalToConflictTheme} beyond the {gdeltGeoMeta.proximityChars}-character theme-proximity window, {gdeltGeoMeta.omittedByReason.duplicateMention} duplicates, {gdeltGeoMeta.omittedByReason.invalidCoordinates} invalid coordinates, {gdeltGeoMeta.omittedByReason.selectionCap} over the selection cap; {gdeltGeoMeta.countryLevelMentionCount} country-level mentions out of scope by design. Points are places mentioned in news text near automated conflict-theme tags — media attention, never verified incidents. Headlines attached for {gdeltGeoMeta.titleEnrichedArticleCount} articles{gdeltGeoMeta.titleEnrichment.status === "ok" ? " via DOC API cross-reference" : "; DOC API title enrichment unavailable"}.
            {gdeltGeoMeta.status === "preserved" ? " Current ingest degraded; prior build-time snapshot retained." : ""}
          </p>
        </div>
      ) : null}

      {ucdpMeta ? (
        <div className="border-t border-white/8 px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> UCDP GED evidence
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/54">
            Fixed version {ucdpMeta.version} ({ucdpMeta.datasetRelease}); {ucdpMeta.ingestedEventCount} high-value records selected from {ucdpMeta.validEventCount} valid/{ucdpMeta.fetchedEventCount} fetched rows, with {ucdpMeta.omittedEventCount} bounded omissions accounted. Authentication uses only a build-time x-ucdp-access-token header. Candidate rows are preliminary and retain per-event review status, actors, precision codes, date ranges, source references, and low/best/high fatalities.
            {ucdpMeta.status === "unconfigured" ? " Token not configured; no new official ingest occurred." : ""}
            {ucdpMeta.status === "degraded" ? " Current ingest degraded; prior authenticated records are retained when available." : ""}
          </p>
        </div>
      ) : null}

      <div className="border-t border-white/8 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
            <Activity className="h-3.5 w-3.5" /> Adaptive render budget
          </div>
          <button type="button" onClick={() => onReducedEffectsChange(!reducedEffects)} className={`rounded-sm border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] ${reducedEffects ? "border-amber-200/30 bg-amber-300/10 text-amber-100" : "border-white/10 bg-white/[0.03] text-white/45"}`}>
            Reduced effects {reducedEffects ? "on" : "off"}
          </button>
        </div>
        {renderStatus ? (
          <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-white/54">
            <p>
              {renderStatus.detailLabel} · {renderStatus.adaptationLabel} · quality {renderStatus.qualityTier} · pixel ratio {renderStatus.pixelRatio.toFixed(2)} ×
              {renderStatus.frameP80Ms ? ` · p80 frame ${renderStatus.frameP80Ms.toFixed(1)} ms over ${renderStatus.frameWindows} measurement window${renderStatus.frameWindows === 1 ? "" : "s"}` : " · frame budget warming up"}.
            </p>
            <p>
              Rendering {renderStatus.renderedTotal.toLocaleString()} adaptive objects or exact incident-source representations in enabled layers; {renderStatus.omittedTotal.toLocaleString()} source records are omitted by adaptive culling in those layers. Omission is render-only: every record remains in filtering, playback, inspection, permalink, and export state. {renderStatus.batchingLabel}.
            </p>
            <p className="text-amber-100/44">
              incidentUncertainty counts uncertainty rings/reticles only, not incident records: culled uncertainty geometry never removes the clickable central incident point or its exact coordinate/precision inspection. Incident H3 aggregation is deterministic membership before culling; cluster counts are exact aggregated non-critical incidents, while rendered/omitted source counts never sample or mutate filter/export scope.
            </p>
            {renderStatus.layerErrors.length > 0 ? (
              <div className="rounded-sm border border-amber-200/16 bg-amber-300/[0.045] px-2 py-1.5" role="status">
                <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-amber-100/68">
                  <AlertTriangle className="h-3 w-3" /> {renderStatus.layerErrorSummary.totalErrors} isolated layer fault{renderStatus.layerErrorSummary.totalErrors === 1 ? "" : "s"} · {renderStatus.layerErrorSummary.deactivatedLayerCount} layer/batch subjects deactivated
                </div>
                <div className="mt-1 space-y-1 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.07em] text-amber-100/52">
                  {renderStatus.layerErrors.slice(0, 5).map((layerError) => (
                    <div key={layerError.key} title={layerError.recovery}>
                      {layerError.label} · {layerError.stage} · {layerError.sharedFailureDomain ? "shared primitive batch" : "isolated batch"} · {layerError.message}
                    </div>
                  ))}
                  {renderStatus.layerErrors.length > 5 ? <div>+{renderStatus.layerErrors.length - 5} additional guarded faults</div> : null}
                </div>
                <p className="mt-1 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.07em] text-white/30">
                  Recovery is automatic on the next input, toggle, quality change, or globe remount. Shared paths/points/particles failures can hide several semantic layers together; this is not claimed as per-layer GPU isolation.
                </p>
              </div>
            ) : null}
            <details className="rounded-sm border border-white/8 bg-white/[0.025] px-2 py-1.5">
              <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-white/38 hover:text-white/62">Exact per-layer adaptive counts</summary>
              <div className="mt-2 space-y-1 font-mono text-[9px] leading-relaxed text-white/42">
                {Object.entries(renderStatus.accounts).map(([key, account]) => (
                  <div key={key}>
                    <div className="flex justify-between gap-2">
                      <span>{key}{account.layerEnabled === false ? " · layer off" : ""}{account.layerDeactivated ? " · isolated off" : ""}</span>
                      <span>
                        {account.layerEnabled === false ? "off" : account.layerDeactivated ? "deactivated" : `${account.rendered}/${account.total}`}
                        {account.layerEnabled !== false && !account.layerDeactivated && account.omitted ? ` · ${account.omitted} omitted` : ""}
                      </span>
                    </div>
                    {account.layerDeactivated ? (
                      <div className="pl-2 text-amber-100/44">
                        guarded {account.layerErrorStage ?? "layer"} fault · {account.layerError ?? "layer deactivated"} · retry automatic on input/toggle/quality/remount
                      </div>
                    ) : null}
                    {account.layerEnabled !== false && !account.layerDeactivated && (account.omitted > 0 || (account.aggregationMode !== undefined) || (account.staleRetained ?? 0) > 0 || (account.unknownTime ?? 0) > 0 || (account.integrityDropped ?? 0) > 0) ? (
                      <div className="pl-2 text-white/28">
                        {[
                          typeof account.cap === "number" ? `cap ${account.cap}` : null,
                          typeof account.outsideViewport === "number" && account.outsideViewport > 0 ? `${account.outsideViewport} outside viewport` : null,
                          typeof account.forcedIncluded === "number" && account.forcedIncluded > 0 ? `${account.forcedIncluded} preserved selection${account.forcedIncluded === 1 ? "" : "s"}` : null,
                          typeof account.expiredWithheld === "number" && account.expiredWithheld > 0 ? `${account.expiredWithheld} expired withheld` : null,
                          typeof account.staleRetained === "number" && account.staleRetained > 0 ? `${account.staleRetained} stale last-known` : null,
                          typeof account.unknownTime === "number" && account.unknownTime > 0 ? `${account.unknownTime} unknown time` : null,
                          typeof account.integrityDropped === "number" && account.integrityDropped > 0 ? `${account.integrityDropped} parse/propagation failures` : null,
                          account.aggregationMode === "h3-hierarchical" ? `H3 r${account.aggregationResolution} exact aggregation` : null,
                          typeof account.glyphRendered === "number" && typeof account.glyphTotal === "number" ? `glyphs ${account.glyphRendered}/${account.glyphTotal}` : null,
                          typeof account.clusteredEventsRendered === "number" && typeof account.clusteredEventsTotal === "number" ? `clustered source incidents ${account.clusteredEventsRendered}/${account.clusteredEventsTotal}` : null,
                          typeof account.clusterGlyphRendered === "number" && typeof account.clusterGlyphTotal === "number" ? `cluster glyphs ${account.clusterGlyphRendered}/${account.clusterGlyphTotal}` : null,
                          typeof account.unassignableEvents === "number" && account.unassignableEvents > 0 ? `${account.unassignableEvents} invalid-coordinate spatial omissions` : null,
                          account.aggregationMode === "raw-incidents" ? `raw-point threshold ${account.rawPointThreshold}` : null,
                        ].filter(Boolean).join(" · ") || "adaptive pipeline"}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          </div>
        ) : <p className="mt-2 text-[11px] text-white/38">Globe render diagnostics are not yet available.</p>}
      </div>

      <div className="border-t border-white/8 px-4 py-3">
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-white/34">
          <Activity className="h-3.5 w-3.5" /> Registered public endpoints
        </div>
        <div className="mt-2 space-y-1.5">
          {Object.entries(snapshot.sources).map(([key, value]) => (
            <div key={key} className="flex items-start justify-between gap-3 text-[11px]">
              <span className="font-mono uppercase tracking-[0.1em] text-white/30">{key}</span>
              <span className="text-right text-white/58">{value}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="border-t border-white/8 px-4 py-3">
        <p className="font-mono text-[9px] uppercase leading-relaxed tracking-[0.12em] text-white/30">
          Attribution and licensing: WarHeatMap is CC BY 4.0; UCDP/Map of Wars, NASA, USGS, ADSB.lol, gpsjam.org, Launch Library, CISA, NIST NVD, FIRST EPSS, and other public feeds retain their own terms. Geolocated news mentions are courtesy of{" "}
          <a href="https://www.gdeltproject.org/" target="_blank" rel="noreferrer" className="text-white/46 underline decoration-white/20 underline-offset-2 hover:text-white/70">The GDELT Project</a>{" "}
          (citation required by GDELT terms of use). Reports are unverified operational leads, not confirmed facts.
        </p>
      </div>

      {(snapshot.errors.length > 0 || conflictError) && (
        <div className="border-t border-amber-200/10 bg-amber-300/[0.035] px-4 py-3">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-amber-100/56">
            <AlertTriangle className="h-3.5 w-3.5" /> Degraded sources
          </div>
          <p className="mt-2 text-xs leading-relaxed text-amber-50/54">
            {[conflictError, ...snapshot.errors].filter(Boolean).join(" · ")}
          </p>
        </div>
      )}
    </aside>
  );
}
