"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OsintSnapshot } from "@/types/conflict";
import { assetPath } from "@/lib/assets";
import {
  applyChunkToSnapshot,
  createEmptyOsintSnapshot,
  createInitialRuntime,
  createLegacyRuntime,
  createRuntimeState,
  createSnapshotShell,
  deriveRuntime,
  sha256Hex,
  validateChunkPayload,
  validateOsintSnapshotManifest,
  type LoadedOsintSnapshot,
  type OsintChunkDomain,
  type OsintChunkPayload,
  type OsintChunkReference,
  type OsintChunkRuntimeState,
  type OsintSnapshotClientControls,
  type OsintSnapshotManifest,
  type OsintSnapshotRuntime,
} from "@/lib/osintSnapshotChunks";
import {
  createIndexedDbLastKnownGoodStorage,
  loadLastKnownGoodSnapshot,
  saveLastKnownGoodSnapshot,
  type LastKnownGoodStorage,
} from "@/lib/offlineCache";
import { createEmptyLastKnownGoodCacheProvenance } from "@/lib/lastKnownGoodCacheTypes";
import {
  computeBackoffDelayMs,
  errorMessage,
  executeWithBoundedRetry,
  idleRetryState,
  isRetryCancellation,
  OSINT_CHUNK_RETRY_POLICY,
  OSINT_POLL_RETRY_POLICY,
  RetryCancelledError,
} from "@/lib/retryPolicy";

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

interface ChunkRecord {
  reference: OsintChunkReference;
  state: OsintChunkRuntimeState;
  payload: OsintChunkPayload | null;
  /** Exact bytes as decoded from the network/cache. Retained only in memory so a complete,
   *  validated generation can be written into IndexedDB without another network fetch. */
  rawText: string | null;
  retrievedAtMs: number | null;
}

interface RuntimeControls {
  refreshInProgress: boolean;
  lastCheckedAt: number | null;
  lastCompletedAt: number | null;
  externalError: string | null;
  integrity: OsintSnapshotRuntime["integrity"];
}

interface JsonArtifact {
  parsed: unknown;
  text: string;
  bytes: number;
  sha256: string | null;
  retrievedAtMs: number;
}

function stateMap(records: Partial<Record<OsintChunkDomain, ChunkRecord>>) {
  const output: Partial<Record<OsintChunkDomain, OsintChunkRuntimeState>> = {};
  for (const [domain, record] of Object.entries(records) as [OsintChunkDomain, ChunkRecord][]) {
    output[domain] = record.state;
  }
  return output;
}

function textByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function fetchJsonArtifact(path: string, signal?: AbortSignal): Promise<JsonArtifact> {
  const response = await fetch(assetPath(path), {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const text = await response.text();
  const bytes = textByteLength(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid JSON: ${errorMessage(error)}`);
  }
  const encoded = new TextEncoder().encode(text);
  return {
    parsed,
    text,
    bytes,
    sha256: await sha256Hex(encoded.buffer as ArrayBuffer),
    retrievedAtMs: Date.now(),
  };
}

function isTerminalFailure(record: ChunkRecord): boolean {
  return record.state.status === "error" || record.state.status === "degraded";
}

function cacheStorageOrNull(ref: { current: LastKnownGoodStorage | null | undefined }): LastKnownGoodStorage | null {
  if (ref.current !== undefined) return ref.current;
  try {
    ref.current = createIndexedDbLastKnownGoodStorage();
  } catch {
    ref.current = null;
  }
  return ref.current;
}

/**
 * Lazy, priority-ordered OSINT snapshot loader with validated data continuity.
 *
 * Correctness rules:
 * - the manifest is the only publication cursor;
 * - conflict/connectivity/environmental chunks complete before any heavy background
 *   chunk is requested, so transport/media never compete with the critical first paint;
 * - every network chunk is byte-count and SHA-256 checked when WebCrypto is available;
 * - cached bytes are used only after generation, schema, checksum, byte-count, hash,
 *   expiration, and semantic validation all pass; cache hits disclose exact provenance;
 * - a failed refresh never silently discards a previously consistent snapshot. Retained
 *   rows are explicitly marked degraded/stale rather than being presented as fresh;
 * - initial absent chunks remain empty and visibly pending — zero rows are never used
 *   to claim negative coverage while a domain is still loading;
 * - bounded retries are serial per artifact and per refresh cycle. Manual retry queues a
 *   replacement cycle or cancels a backoff wait; it never creates overlapping requests.
 */
export function useOsintSnapshot(): LoadedOsintSnapshot {
  const snapshotDataRef = useRef<OsintSnapshot>(createEmptyOsintSnapshot());
  const manifestRef = useRef<OsintSnapshotManifest | null>(null);
  const recordsRef = useRef<Partial<Record<OsintChunkDomain, ChunkRecord>>>({});
  const runtimeControlsRef = useRef<RuntimeControls>({
    refreshInProgress: false,
    lastCheckedAt: null,
    lastCompletedAt: null,
    externalError: null,
    integrity: "pending",
  });
  const cacheProvenanceRef = useRef(createEmptyLastKnownGoodCacheProvenance("empty"));
  const retryStateRef = useRef(idleRetryState(OSINT_CHUNK_RETRY_POLICY.maxAttempts));
  const pollingStateRef = useRef({
    baseIntervalMs: REFRESH_INTERVAL_MS,
    nextPollAtMs: null as number | null,
    consecutiveFailures: 0,
    backoffInUse: false,
    maxBackoffAttempts: OSINT_POLL_RETRY_POLICY.maxAttempts,
  });
  const browserOnlineRef = useRef<boolean | null>(null);
  const cacheStorageRef = useRef<LastKnownGoodStorage | null | undefined>(undefined);
  const legacyModeRef = useRef(false);
  const cancelledRef = useRef(false);
  const inFlightRef = useRef(false);
  const manualQueuedRef = useRef(false);
  const cycleSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const retryWaitAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const runCycleRef = useRef<((trigger: "initial" | "auto" | "manual") => void) | null>(null);
  const publishRef = useRef<(() => void) | null>(null);

  const refreshControl = useCallback(() => {
    if (pollTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollingStateRef.current = { ...pollingStateRef.current, nextPollAtMs: null };
    if (inFlightRef.current) {
      manualQueuedRef.current = true;
      // If the cycle is merely sleeping before another bounded attempt, cancel that wait so
      // the queued manual cycle can begin as soon as the current serial operation unwinds.
      if (retryStateRef.current.status === "waiting") retryWaitAbortRef.current?.abort();
      return;
    }
    runCycleRef.current?.("manual");
  }, []);

  const cancelScheduledRetryControl = useCallback(() => {
    manualQueuedRef.current = false;
    if (retryStateRef.current.status === "waiting" || retryStateRef.current.status === "in-flight") {
      retryWaitAbortRef.current?.abort();
      retryStateRef.current = {
        ...retryStateRef.current,
        status: "cancelled",
        nextRunAtMs: null,
        delayMs: null,
      };
      publishRef.current?.();
    }
  }, []);

  const controls: OsintSnapshotClientControls = useMemo(() => ({
    refresh: refreshControl,
    cancelScheduledRetry: cancelScheduledRetryControl,
  }), [refreshControl, cancelScheduledRetryControl]);

  const [snapshot, setSnapshot] = useState<LoadedOsintSnapshot>(() => ({
    ...createEmptyOsintSnapshot(),
    runtime: createInitialRuntime(),
    controls,
  }));

  useEffect(() => {
    cancelledRef.current = false;

    const withControls = (data: OsintSnapshot, runtime: OsintSnapshotRuntime): LoadedOsintSnapshot => ({
      ...data,
      runtime,
      controls,
    });

    const publish = (controlsOverride: Partial<RuntimeControls> = {}) => {
      if (cancelledRef.current) return;
      const runtimeControls = { ...runtimeControlsRef.current, ...controlsOverride };
      runtimeControlsRef.current = runtimeControls;
      const runtime = deriveRuntime({
        manifest: manifestRef.current,
        chunkStates: stateMap(recordsRef.current),
        refreshInProgress: runtimeControls.refreshInProgress,
        lastCheckedAt: runtimeControls.lastCheckedAt,
        lastCompletedAt: runtimeControls.lastCompletedAt,
        externalError: runtimeControls.externalError,
        integrity: runtimeControls.integrity,
        cache: cacheProvenanceRef.current,
        retry: retryStateRef.current,
        polling: pollingStateRef.current,
        browserOnline: browserOnlineRef.current,
      });
      setSnapshot(withControls(snapshotDataRef.current, runtime));
    };
    publishRef.current = publish;

    const clearPollTimer = () => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const scheduleNextPoll = () => {
      clearPollTimer();
      if (cancelledRef.current) return;
      const failures = Math.min(pollingStateRef.current.consecutiveFailures, OSINT_POLL_RETRY_POLICY.maxAttempts);
      const delay = failures === 0
        ? REFRESH_INTERVAL_MS
        : computeBackoffDelayMs(failures, OSINT_POLL_RETRY_POLICY, Math.random());
      const nextPollAtMs = Date.now() + delay;
      pollingStateRef.current = {
        ...pollingStateRef.current,
        nextPollAtMs,
        backoffInUse: failures > 0,
      };
      pollTimerRef.current = window.setTimeout(() => {
        pollTimerRef.current = null;
        runCycleRef.current?.("auto");
      }, delay);
      publish();
    };

    const updatePollingAfterCycle = (failed: boolean) => {
      const current = pollingStateRef.current.consecutiveFailures;
      pollingStateRef.current = {
        ...pollingStateRef.current,
        consecutiveFailures: failed ? Math.min(OSINT_POLL_RETRY_POLICY.maxAttempts, current + 1) : 0,
      };
    };

    const reconcileRecords = (manifest: OsintSnapshotManifest) => {
      const prior = recordsRef.current;
      const next: Partial<Record<OsintChunkDomain, ChunkRecord>> = {};
      for (const reference of manifest.chunks) {
        const previous = prior[reference.id];
        const exactLoadedArtifactReusable = Boolean(
          previous?.payload
          && previous.reference.sha256 === reference.sha256
          && previous.reference.bytes === reference.bytes
          && previous.state.status === "loaded"
          && !previous.state.error,
        );
        if (exactLoadedArtifactReusable && previous) {
          next[reference.id] = {
            reference,
            state: {
              ...createRuntimeState(reference, "loaded"),
              loadedAt: previous.state.loadedAt,
              dataOrigin: previous.state.dataOrigin,
              stale: reference.retrieval.preservedOrStale,
            },
            payload: previous.payload,
            rawText: previous.rawText,
            retrievedAtMs: previous.retrievedAtMs,
          };
          continue;
        }

        const state = createRuntimeState(reference, "pending");
        if (previous?.payload) {
          // Rows remain visible while their replacement is fetched, but every chunk state
          // explicitly says they are retained rather than part of the new fetch. Cache-byte
          // provenance is preserved; memory-retained means prior network bytes in this tab.
          state.retainedFromPrevious = true;
          state.stale = true;
          state.dataOrigin = previous.state.dataOrigin === "offline-cache" || previous.state.dataOrigin === "legacy-fallback"
            ? previous.state.dataOrigin
            : "memory-retained";
        }
        next[reference.id] = {
          reference,
          state,
          payload: previous?.payload ?? null,
          rawText: previous?.rawText ?? null,
          retrievedAtMs: previous?.retrievedAtMs ?? null,
        };
      }
      recordsRef.current = next;
      // Integrity is per generation/retry, not a sticky process-global failure: a later
      // verified generation can recover, while any new hash mismatch still fails closed.
      runtimeControlsRef.current.integrity = "pending";

      const shell = createSnapshotShell(manifest);
      let assembled: OsintSnapshot = shell;
      for (const record of Object.values(next)) {
        if (record.payload) assembled = applyChunkToSnapshot(assembled, record.payload);
      }
      snapshotDataRef.current = assembled;
    };

    const loadChunk = async (domain: OsintChunkDomain, cycle: number, networkAbort: AbortSignal, retryWaitAbort: AbortSignal) => {
      const record = recordsRef.current[domain];
      if (!record) return;
      if (record.state.status === "loaded" && !record.state.retainedFromPrevious) return;
      record.state = { ...record.state, status: "loading", error: null };
      publish();
      try {
        const artifact = await executeWithBoundedRetry(async ({ signal: retrySignal }) => {
          if (cancelledRef.current || cycle !== cycleSeqRef.current || retrySignal?.aborted) throw new RetryCancelledError();
          const response = await fetch(assetPath(`/${record.reference.path}`), {
            cache: "no-store",
            headers: { Accept: "application/json" },
            signal: networkAbort,
          });
          if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
          const buffer = await response.arrayBuffer();
          if (buffer.byteLength !== record.reference.bytes) {
            throw new Error(`byte-count drift: received ${buffer.byteLength}, manifest declares ${record.reference.bytes}`);
          }
          const digest = await sha256Hex(buffer);
          const integrityAvailable = digest !== null;
          if (digest && digest !== record.reference.sha256) {
            runtimeControlsRef.current.integrity = "failed";
            throw new Error("SHA-256 drift between chunk bytes and manifest");
          }
          if (!integrityAvailable && runtimeControlsRef.current.integrity !== "failed") {
            runtimeControlsRef.current.integrity = "unavailable";
          }
          const text = new TextDecoder().decode(buffer);
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch (error) {
            throw new Error(`invalid JSON: ${errorMessage(error)}`);
          }
          if (!manifestRef.current) throw new Error("manifest disappeared during chunk load");
          const validation = validateChunkPayload(parsed, record.reference, manifestRef.current);
          if (!validation.payload) throw new Error(validation.errors.join("; "));
          return { payload: validation.payload, text, retrievedAtMs: Date.now() };
        }, {
          policy: OSINT_CHUNK_RETRY_POLICY,
          signal: retryWaitAbort,
          onRetry: (notice) => {
            if (cancelledRef.current || cycle !== cycleSeqRef.current) return;
            retryStateRef.current = {
              status: "waiting",
              attempt: notice.attempt,
              maxAttempts: notice.maxAttempts,
              nextRunAtMs: notice.nextRunAtMs,
              delayMs: notice.delayMs,
              consecutiveFailures: notice.attempt - 1,
              lastError: notice.error,
            };
            record.state = {
              ...record.state,
              status: "loading",
              error: `bounded retry ${notice.attempt}/${notice.maxAttempts} scheduled after: ${notice.error}`,
            };
            publish();
          },
        });
        if (cancelledRef.current || cycle !== cycleSeqRef.current) return;
        record.payload = artifact.payload;
        record.rawText = artifact.text;
        record.retrievedAtMs = artifact.retrievedAtMs;
        record.state = {
          ...record.state,
          status: "loaded",
          error: null,
          retainedFromPrevious: false,
          stale: record.reference.retrieval.preservedOrStale,
          loadedAt: artifact.retrievedAtMs,
          dataOrigin: "network",
        };
        snapshotDataRef.current = applyChunkToSnapshot(snapshotDataRef.current, artifact.payload);
        publish();
      } catch (error) {
        if (cancelledRef.current || cycle !== cycleSeqRef.current) return;
        const cancelledRetry = isRetryCancellation(error);
        const message = cancelledRetry ? "bounded retry cancelled by operator" : errorMessage(error);
        const retained = record.payload !== null;
        record.state = {
          ...record.state,
          status: retained ? "degraded" : "error",
          error: message,
          retainedFromPrevious: retained,
          stale: true,
          loadedAt: retained ? record.state.loadedAt : null,
          dataOrigin: retained ? record.state.dataOrigin : "none",
        };
        publish();
      }
    };

    const loadLegacyFallback = async (manifestError: string, networkAbort: AbortSignal, retryWaitAbort: AbortSignal) => {
      try {
        const artifact = await executeWithBoundedRetry(
          ({ signal }) => {
            if (signal?.aborted) throw new RetryCancelledError();
            return fetchJsonArtifact("/data/osint-snapshot.json", networkAbort);
          },
          { policy: OSINT_CHUNK_RETRY_POLICY, signal: retryWaitAbort },
        );
        if (cancelledRef.current) return;
        legacyModeRef.current = true;
        recordsRef.current = {};
        const payload = artifact.parsed as Partial<OsintSnapshot>;
        snapshotDataRef.current = { ...createEmptyOsintSnapshot(), ...payload };
        cacheProvenanceRef.current = {
          ...cacheProvenanceRef.current,
          used: false,
          status: cacheProvenanceRef.current.publicationSha256 ? "ready" : cacheProvenanceRef.current.status,
        };
        const checkedAt = Date.now();
        const detail = `domain manifest unavailable (${manifestError}); compatibility monolith loaded instead`;
        runtimeControlsRef.current = {
          ...runtimeControlsRef.current,
          refreshInProgress: false,
          lastCheckedAt: checkedAt,
          lastCompletedAt: checkedAt,
          externalError: detail,
          integrity: "unavailable",
        };
        const legacyRuntime = createLegacyRuntime(snapshotDataRef.current, detail, checkedAt);
        setSnapshot(withControls(snapshotDataRef.current, {
          ...legacyRuntime,
          cache: cacheProvenanceRef.current,
          retry: retryStateRef.current,
          polling: pollingStateRef.current,
          browserOnline: browserOnlineRef.current,
        }));
      } catch (legacyError) {
        if (cancelledRef.current) return;
        const detail = `domain manifest unavailable (${manifestError}); compatibility monolith also failed (${errorMessage(legacyError)})`;
        // A cached or retained chunked snapshot must never be relabelled as monolith bytes
        // merely because the monolith fallback also failed. Preserve exact chunk provenance.
        if (snapshotDataRef.current.fetchedAt && Object.keys(recordsRef.current).length > 0) {
          publish({ refreshInProgress: false, externalError: detail, lastCompletedAt: Date.now() });
        } else {
          manifestRef.current = null;
          recordsRef.current = {};
          snapshotDataRef.current = createEmptyOsintSnapshot();
          publish({ refreshInProgress: false, externalError: detail, lastCompletedAt: Date.now() });
        }
      }
    };

    const persistValidatedGeneration = async (manifestArtifact: JsonArtifact, cycle: number) => {
      const storage = cacheStorageOrNull(cacheStorageRef);
      if (!storage) {
        cacheProvenanceRef.current = {
          ...createEmptyLastKnownGoodCacheProvenance("unavailable"),
          storage: "unavailable",
          writeError: "IndexedDB unavailable",
        };
        publish();
        return;
      }
      const records = Object.values(recordsRef.current);
      if (!manifestRef.current || records.length !== manifestRef.current.chunks.length) return;
      const chunks = [];
      for (const reference of manifestRef.current.chunks) {
        const record = recordsRef.current[reference.id];
        if (!record?.payload || !record.rawText || record.retrievedAtMs === null) return;
        chunks.push({ reference, payloadText: record.rawText, retrievedAtMs: record.retrievedAtMs });
      }
      cacheProvenanceRef.current = { ...cacheProvenanceRef.current, status: "writing", writeError: null };
      publish();
      const result = await saveLastKnownGoodSnapshot(storage, {
        manifestText: manifestArtifact.text,
        manifestRetrievedAtMs: manifestArtifact.retrievedAtMs,
        chunks,
      });
      if (cancelledRef.current) return;
      const prior = cacheProvenanceRef.current;
      if (result.saved) {
        const samePublication = prior.publicationSha256 === result.provenance.publicationSha256;
        cacheProvenanceRef.current = {
          ...result.provenance,
          used: samePublication ? prior.used : false,
          status: samePublication && prior.used ? "used" : result.provenance.status,
          verifiedAgainstLivePublicationAtMs: samePublication ? prior.verifiedAgainstLivePublicationAtMs : null,
        };
      } else {
        cacheProvenanceRef.current = {
          ...prior,
          status: "write-error",
          writeError: result.error,
          issues: [...prior.issues, result.error ?? "unknown cache write failure"].filter(Boolean),
        };
      }
      if (cycle === cycleSeqRef.current) publish();
    };

    const hydrateLastKnownGoodCache = async () => {
      const storage = cacheStorageOrNull(cacheStorageRef);
      cacheProvenanceRef.current = {
        ...createEmptyLastKnownGoodCacheProvenance(storage ? "checking" : "unavailable"),
        storage: storage ? "indexeddb" : "unavailable",
      };
      publish();
      const result = await loadLastKnownGoodSnapshot(storage);
      if (cancelledRef.current) return;
      cacheProvenanceRef.current = result.provenance;
      if (result.status !== "hit" || !result.manifest) {
        publish();
        return;
      }

      manifestRef.current = result.manifest;
      const next: Partial<Record<OsintChunkDomain, ChunkRecord>> = {};
      let assembled = createSnapshotShell(result.manifest);
      for (const cachedChunk of result.chunks) {
        const state = createRuntimeState(cachedChunk.reference, "loaded");
        state.dataOrigin = "offline-cache";
        state.loadedAt = cachedChunk.retrievedAtMs;
        state.stale = cachedChunk.reference.retrieval.preservedOrStale;
        next[cachedChunk.reference.id] = {
          reference: cachedChunk.reference,
          state,
          payload: cachedChunk.payload,
          rawText: cachedChunk.payloadText,
          retrievedAtMs: cachedChunk.retrievedAtMs,
        };
        assembled = applyChunkToSnapshot(assembled, cachedChunk.payload);
      }
      recordsRef.current = next;
      snapshotDataRef.current = assembled;
      legacyModeRef.current = false;
      runtimeControlsRef.current.integrity = "verified";
      cacheProvenanceRef.current = { ...cacheProvenanceRef.current, used: true, status: "used" };
      publish();
    };

    const runCycle = async (trigger: "initial" | "auto" | "manual") => {
      if (inFlightRef.current) {
        if (trigger === "manual") manualQueuedRef.current = true;
        return;
      }
      inFlightRef.current = true;
      clearPollTimer();
      const networkController = new AbortController();
      const retryWaitController = new AbortController();
      activeAbortRef.current = networkController;
      retryWaitAbortRef.current = retryWaitController;
      const cycle = ++cycleSeqRef.current;
      let cycleHadFailure = false;
      retryStateRef.current = {
        status: "in-flight",
        attempt: 1,
        maxAttempts: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
        nextRunAtMs: null,
        delayMs: null,
        consecutiveFailures: 0,
        lastError: null,
      };
      runtimeControlsRef.current = {
        ...runtimeControlsRef.current,
        refreshInProgress: true,
        externalError: null,
      };
      publish();
      try {
        let manifestArtifact: JsonArtifact;
        let manifest: OsintSnapshotManifest;
        try {
          manifestArtifact = await executeWithBoundedRetry(
            ({ signal }) => {
              if (signal?.aborted) throw new RetryCancelledError();
              return fetchJsonArtifact("/data/osint/manifest.json", networkController.signal);
            },
            {
              policy: OSINT_CHUNK_RETRY_POLICY,
              signal: retryWaitController.signal,
              onRetry: (notice) => {
                retryStateRef.current = {
                  status: "waiting",
                  attempt: notice.attempt,
                  maxAttempts: notice.maxAttempts,
                  nextRunAtMs: notice.nextRunAtMs,
                  delayMs: notice.delayMs,
                  consecutiveFailures: notice.attempt - 1,
                  lastError: notice.error,
                };
                publish();
              },
            },
          );
          const validation = validateOsintSnapshotManifest(manifestArtifact.parsed);
          if (!validation.manifest) throw new Error(validation.errors.join("; "));
          manifest = validation.manifest;
        } catch (error) {
          // Cancellation of a backoff wait is an operator control flow signal, not evidence
          // that the monolithic fallback is needed. The queued manual cycle (if any) starts
          // only after this serial cycle has fully unwound.
          if (isRetryCancellation(error)) {
            cycleHadFailure = false;
            return;
          }
          cycleHadFailure = true;
          await loadLegacyFallback(errorMessage(error), networkController.signal, retryWaitController.signal);
          return;
        }
        if (cancelledRef.current || cycle !== cycleSeqRef.current) return;
        legacyModeRef.current = false;
        const unchanged = manifestRef.current
          && manifestRef.current.generatedAt === manifest.generatedAt
          && manifestRef.current.publication.combinedSha256 === manifest.publication.combinedSha256;
        manifestRef.current = manifest;
        runtimeControlsRef.current.lastCheckedAt = Date.now();
        if (cacheProvenanceRef.current.publicationSha256 === manifest.publication.combinedSha256) {
          cacheProvenanceRef.current = {
            ...cacheProvenanceRef.current,
            verifiedAgainstLivePublicationAtMs: Date.now(),
          };
        }
        const terminalFailureNeedsRetry = Object.values(recordsRef.current).some(isTerminalFailure);
        if (unchanged && !terminalFailureNeedsRetry && Object.keys(recordsRef.current).length === manifest.chunks.length) {
          publish({ refreshInProgress: false, lastCompletedAt: Date.now(), externalError: null });
          return;
        }

        reconcileRecords(manifest);
        publish();
        const ordered = [...manifest.chunks].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
        const critical = ordered.filter((reference) => reference.critical);
        const background = ordered.filter((reference) => !reference.critical);

        // Bandwidth priority is real, not cosmetic: no heavy transport/media request is
        // even created until every critical conflict/context request has settled.
        await Promise.allSettled(critical.map((reference) => loadChunk(reference.id, cycle, networkController.signal, retryWaitController.signal)));
        if (cancelledRef.current || cycle !== cycleSeqRef.current) return;
        publish();
        await Promise.allSettled(background.map((reference) => loadChunk(reference.id, cycle, networkController.signal, retryWaitController.signal)));
        if (cancelledRef.current || cycle !== cycleSeqRef.current) return;

        const records = Object.values(recordsRef.current);
        const allLoaded = records.length === manifest.chunks.length && records.every((record) => record.state.status === "loaded");
        cycleHadFailure = records.some(isTerminalFailure) || runtimeControlsRef.current.integrity === "failed";
        const integrity = runtimeControlsRef.current.integrity === "failed"
          ? "failed"
          : allLoaded
            ? (runtimeControlsRef.current.integrity === "unavailable" ? "unavailable" : "verified")
            : runtimeControlsRef.current.integrity === "unavailable" ? "unavailable" : "pending";
        retryStateRef.current = cycleHadFailure
          ? {
            status: "exhausted",
            attempt: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            maxAttempts: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            nextRunAtMs: null,
            delayMs: null,
            consecutiveFailures: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            lastError: records.map((record) => record.state.error).find((error): error is string => Boolean(error)) ?? null,
          }
          : idleRetryState(OSINT_CHUNK_RETRY_POLICY.maxAttempts);
        publish({ refreshInProgress: false, lastCompletedAt: Date.now(), externalError: null, integrity });
        if (allLoaded && integrity === "verified") void persistValidatedGeneration(manifestArtifact, cycle);
      } catch (error) {
        cycleHadFailure = true;
        if (!cancelledRef.current && cycle === cycleSeqRef.current) {
          retryStateRef.current = {
            status: isRetryCancellation(error) ? "cancelled" : "exhausted",
            attempt: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            maxAttempts: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            nextRunAtMs: null,
            delayMs: null,
            consecutiveFailures: OSINT_CHUNK_RETRY_POLICY.maxAttempts,
            lastError: errorMessage(error),
          };
          publish({ refreshInProgress: false, externalError: errorMessage(error) });
        }
      } finally {
        if (activeAbortRef.current === networkController) activeAbortRef.current = null;
        if (retryWaitAbortRef.current === retryWaitController) retryWaitAbortRef.current = null;
        inFlightRef.current = false;
        if (!cancelledRef.current && cycle === cycleSeqRef.current) {
          updatePollingAfterCycle(cycleHadFailure);
          scheduleNextPoll();
        }
        if (!cancelledRef.current && manualQueuedRef.current) {
          manualQueuedRef.current = false;
          window.setTimeout(() => runCycleRef.current?.("manual"), 0);
        }
      }
    };
    runCycleRef.current = (trigger) => { void runCycle(trigger); };

    const updateOnlineState = () => {
      browserOnlineRef.current = typeof navigator === "undefined" ? null : navigator.onLine;
      publish();
    };
    updateOnlineState();
    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);

    // IndexedDB hydration is deliberately ordered before the first network cycle. It is a
    // local read of a few immutable megabytes and gives immediate read-only continuity when
    // the network is absent; it never blocks or replaces a later validated live publication.
    void (async () => {
      await hydrateLastKnownGoodCache();
      if (!cancelledRef.current) void runCycle("initial");
    })();

    return () => {
      cancelledRef.current = true;
      cycleSeqRef.current += 1;
      clearPollTimer();
      activeAbortRef.current?.abort();
      retryWaitAbortRef.current?.abort();
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
      runCycleRef.current = null;
      publishRef.current = null;
    };
  }, [controls]);

  return snapshot;
}
