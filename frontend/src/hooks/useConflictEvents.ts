"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadConflictEvents } from "@/lib/conflictData";
import type { ConflictEvent, IncidentCorrelationStats, SourceGovernanceLedger } from "@/types/conflict";
import {
  computeBackoffDelayMs,
  CONFLICT_REFRESH_RETRY_POLICY,
  idleRetryState,
  type RetryRuntimeSnapshot,
} from "@/lib/retryPolicy";

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

interface ConflictEventsState {
  events: ConflictEvent[];
  source: "live" | "fallback" | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastUpdated: number | null;
  correlation: IncidentCorrelationStats | null;
  paused: boolean;
  retry: RetryRuntimeSnapshot;
  setPaused: (paused: boolean) => void;
  refresh: () => Promise<void>;
  cancelRetry: () => void;
}

/**
 * Independent live/fallback conflict ingestion. Automatic retries are bounded and never
 * overlap: a retry timer is only armed after the prior serial refresh settles, manual
 * refresh is ignored while a request is in flight, and cancellation aborts both the timer
 * and the underlying fetch. Snapshot-derived conflict rows remain the explicit fallback;
 * they are never represented as a live confirmation.
 */
export function useConflictEvents(snapshotEvents: ConflictEvent[] = [], sourceGovernanceLedger: SourceGovernanceLedger | null = null): ConflictEventsState {
  const [events, setEvents] = useState<ConflictEvent[]>([]);
  const [source, setSource] = useState<"live" | "fallback" | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [correlation, setCorrelation] = useState<IncidentCorrelationStats | null>(null);
  const [paused, setPaused] = useState(false);
  const [retry, setRetry] = useState<RetryRuntimeSnapshot>(() => idleRetryState(CONFLICT_REFRESH_RETRY_POLICY.maxAttempts));
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const consecutiveFailuresRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const performRef = useRef<() => Promise<void>>(async () => undefined);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const performRefresh = useCallback(async () => {
    if (inFlightRef.current) return;
    clearRetryTimer();
    inFlightRef.current = true;
    const requestId = ++requestSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setRefreshing(true);
    setRetry({
      status: "in-flight",
      attempt: Math.min(CONFLICT_REFRESH_RETRY_POLICY.maxAttempts, consecutiveFailuresRef.current + 1),
      maxAttempts: CONFLICT_REFRESH_RETRY_POLICY.maxAttempts,
      nextRunAtMs: null,
      delayMs: null,
      consecutiveFailures: consecutiveFailuresRef.current,
      lastError: null,
    });
    try {
      const result = await loadConflictEvents(snapshotEvents, sourceGovernanceLedger, { signal: controller.signal });
      if (!mountedRef.current || requestId !== requestSeqRef.current || controller.signal.aborted) return;
      setEvents(result.events);
      setSource(result.source);
      setError(result.error);
      setLastUpdated(result.fetchedAt);
      setCorrelation(result.correlation);

      const degraded = result.source !== "live" || Boolean(result.error);
      if (!degraded) {
        consecutiveFailuresRef.current = 0;
        setRetry(idleRetryState(CONFLICT_REFRESH_RETRY_POLICY.maxAttempts));
      } else {
        consecutiveFailuresRef.current += 1;
        const nextAttempt = consecutiveFailuresRef.current + 1;
        const message = result.error ?? "live conflict feed unavailable; fallback rows retained";
        if (nextAttempt <= CONFLICT_REFRESH_RETRY_POLICY.maxAttempts) {
          const delayMs = computeBackoffDelayMs(consecutiveFailuresRef.current, CONFLICT_REFRESH_RETRY_POLICY, Math.random());
          const nextRunAtMs = Date.now() + delayMs;
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            void performRef.current();
          }, delayMs);
          setRetry({
            status: "waiting",
            attempt: nextAttempt,
            maxAttempts: CONFLICT_REFRESH_RETRY_POLICY.maxAttempts,
            nextRunAtMs,
            delayMs,
            consecutiveFailures: consecutiveFailuresRef.current,
            lastError: message,
          });
        } else {
          setRetry({
            status: "exhausted",
            attempt: CONFLICT_REFRESH_RETRY_POLICY.maxAttempts,
            maxAttempts: CONFLICT_REFRESH_RETRY_POLICY.maxAttempts,
            nextRunAtMs: null,
            delayMs: null,
            consecutiveFailures: consecutiveFailuresRef.current,
            lastError: message,
          });
        }
      }
    } catch (err) {
      if (!mountedRef.current || requestId !== requestSeqRef.current || controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : "Unable to refresh conflict intelligence";
      setError(message);
      consecutiveFailuresRef.current += 1;
      setRetry({
        status: consecutiveFailuresRef.current >= CONFLICT_REFRESH_RETRY_POLICY.maxAttempts ? "exhausted" : "waiting",
        attempt: Math.min(CONFLICT_REFRESH_RETRY_POLICY.maxAttempts, consecutiveFailuresRef.current + 1),
        maxAttempts: CONFLICT_REFRESH_RETRY_POLICY.maxAttempts,
        nextRunAtMs: null,
        delayMs: null,
        consecutiveFailures: consecutiveFailuresRef.current,
        lastError: message,
      });
    } finally {
      if (!mountedRef.current || requestId !== requestSeqRef.current) return;
      inFlightRef.current = false;
      if (activeAbortRef.current === controller) activeAbortRef.current = null;
      setLoading(false);
      setRefreshing(false);
    }
  }, [snapshotEvents, sourceGovernanceLedger, clearRetryTimer]);

  useEffect(() => {
    performRef.current = performRefresh;
  }, [performRefresh]);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    clearRetryTimer();
    consecutiveFailuresRef.current = 0;
    await performRef.current();
  }, [clearRetryTimer]);

  const cancelRetry = useCallback(() => {
    clearRetryTimer();
    activeAbortRef.current?.abort();
    consecutiveFailuresRef.current = 0;
    setRetry((current) => ({
      ...current,
      status: "cancelled",
      nextRunAtMs: null,
      delayMs: null,
    }));
  }, [clearRetryTimer]);

  useEffect(() => {
    mountedRef.current = true;
    const initialLoad = window.setTimeout(() => void performRef.current(), 0);
    const interval = paused ? 0 : window.setInterval(() => void performRef.current(), REFRESH_INTERVAL_MS);
    return () => {
      mountedRef.current = false;
      window.clearTimeout(initialLoad);
      window.clearInterval(interval);
      clearRetryTimer();
      activeAbortRef.current?.abort();
    };
  }, [performRefresh, paused, clearRetryTimer]);

  useEffect(() => {
    if (!paused) return;
    clearRetryTimer();
    const discloseCancellation = window.setTimeout(() => {
      setRetry((current) => current.status === "waiting" ? { ...current, status: "cancelled", nextRunAtMs: null, delayMs: null } : current);
    }, 0);
    return () => window.clearTimeout(discloseCancellation);
  }, [paused, clearRetryTimer]);

  return { events, source, loading, refreshing, error, lastUpdated, correlation, paused, retry, setPaused, refresh, cancelRetry };
}
