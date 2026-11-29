/**
 * Bounded retry primitives shared by snapshot publication loading and independent
 * conflict-feed refresh.
 *
 * The important correctness properties are deterministic and testable here rather than
 * being embedded in React effects:
 * - attempts are finite (`maxAttempts` includes the first attempt);
 * - delays grow exponentially, are symmetrically jittered, and remain inside explicit
 *   millisecond bounds;
 * - cancellation wins over retry scheduling and is never swallowed as a data failure;
 * - the caller owns concurrency. These helpers never spawn a parallel operation, so a
 *   hook can guarantee non-overlapping requests by awaiting the returned promise.
 */
export interface BoundedRetryPolicy {
  /** Total attempts including the initial attempt. */
  maxAttempts: number;
  /** First post-failure delay before exponential growth. */
  baseDelayMs: number;
  /** Hard upper bound for any scheduled delay, including jitter. */
  maxDelayMs: number;
  /** Symmetric jitter ratio in [0, 1]. 0.25 means ±25% around the exponential value. */
  jitterRatio: number;
}

export interface RetryRuntimeSnapshot {
  status: "idle" | "in-flight" | "waiting" | "exhausted" | "cancelled";
  /** Next attempt number when waiting, or the attempt currently in flight. */
  attempt: number;
  maxAttempts: number;
  nextRunAtMs: number | null;
  delayMs: number | null;
  consecutiveFailures: number;
  lastError: string | null;
}

export interface RetryFailureNotice {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  nextRunAtMs: number;
  error: string;
}

export const IDLE_RETRY_STATE: RetryRuntimeSnapshot = {
  status: "idle",
  attempt: 0,
  maxAttempts: 0,
  nextRunAtMs: null,
  delayMs: null,
  consecutiveFailures: 0,
  lastError: null,
};

export function idleRetryState(maxAttempts = 0): RetryRuntimeSnapshot {
  return { ...IDLE_RETRY_STATE, maxAttempts };
}

/** Retry policy for one static domain artifact. Deployment races are possible but endless
 *  retries are not: initial fetch plus two bounded retries. */
export const OSINT_CHUNK_RETRY_POLICY: BoundedRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 650,
  maxDelayMs: 4_000,
  jitterRatio: 0.25,
};

/** Backoff between whole publication polling cycles after a cycle failure. The base is
 *  intentionally the normal polling interval; failure only increases the interval. */
export const OSINT_POLL_RETRY_POLICY: BoundedRetryPolicy = {
  maxAttempts: 6,
  baseDelayMs: 5 * 60 * 1000,
  maxDelayMs: 30 * 60 * 1000,
  jitterRatio: 0.2,
};

/** Independent live-conflict refresh retries. These are scheduled after a fallback result,
 *  not allowed to overlap, and reset after a confirmed live result. */
export const CONFLICT_REFRESH_RETRY_POLICY: BoundedRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 4_000,
  maxDelayMs: 20_000,
  jitterRatio: 0.25,
};

export class RetryCancelledError extends Error {
  readonly code = "retry-cancelled";

  constructor(message = "retry cancelled") {
    super(message);
    this.name = "RetryCancelledError";
  }
}

export class RetryExhaustedError extends Error {
  readonly code = "retry-exhausted";
  readonly attempts: number;
  readonly lastErrorMessage: string;

  constructor(attempts: number, lastError: unknown) {
    const message = errorMessage(lastError);
    super(`retry exhausted after ${attempts} attempt${attempts === 1 ? "" : "s"}: ${message}`);
    this.name = "RetryExhaustedError";
    this.attempts = attempts;
    this.lastErrorMessage = message;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isRetryCancellation(error: unknown): boolean {
  return error instanceof RetryCancelledError
    || (error instanceof DOMException && error.name === "AbortError")
    || (error instanceof Error && error.name === "AbortError");
}

function normalizedJitterRatio(policy: BoundedRetryPolicy): number {
  if (!Number.isFinite(policy.jitterRatio)) return 0;
  return Math.min(1, Math.max(0, policy.jitterRatio));
}

/**
 * Compute a bounded exponential delay. `attempt` is the failed attempt number (1 means the
 * delay before the second attempt). `randomValue` must be in [0, 1); passing fixed values
 * makes the exact lower/upper jitter bounds deterministic in tests.
 */
export function computeBackoffDelayMs(attempt: number, policy: BoundedRetryPolicy, randomValue = 0.5): number {
  const safeAttempt = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const base = Math.max(0, policy.baseDelayMs);
  const max = Math.max(0, policy.maxDelayMs);
  if (base === 0 || max === 0) return 0;
  const exponential = Math.min(max, base * 2 ** (safeAttempt - 1));
  const jitterRatio = normalizedJitterRatio(policy);
  const jitterWidth = exponential * jitterRatio;
  const random = Math.min(0.999999999999, Math.max(0, Number.isFinite(randomValue) ? randomValue : 0.5));
  const jittered = exponential - jitterWidth + random * 2 * jitterWidth;
  return Math.max(0, Math.min(max, Math.round(jittered)));
}

export function retryBoundsMs(attempt: number, policy: BoundedRetryPolicy): { minMs: number; maxMs: number } {
  const safeAttempt = Math.max(1, Math.floor(Number.isFinite(attempt) ? attempt : 1));
  const exponential = Math.min(Math.max(0, policy.maxDelayMs), Math.max(0, policy.baseDelayMs) * 2 ** (safeAttempt - 1));
  const width = exponential * normalizedJitterRatio(policy);
  return {
    minMs: Math.max(0, Math.round(exponential - width)),
    maxMs: Math.max(0, Math.min(Math.max(0, policy.maxDelayMs), Math.round(exponential + width))),
  };
}

export function sleepWithCancellation(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new RetryCancelledError());
  if (ms <= 0) return signal ? Promise.resolve() : Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      reject(new RetryCancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Execute one operation serially with bounded exponential backoff. The helper awaits every
 * attempt before scheduling another; it therefore cannot create overlapping requests.
 * Cancellation is propagated as RetryCancelledError rather than being retried or converted
 * into a data-quality failure.
 */
export async function executeWithBoundedRetry<T>(operation: (context: { attempt: number; signal?: AbortSignal }) => Promise<T>, {
  policy,
  signal,
  random = Math.random,
  sleep = sleepWithCancellation,
  onRetry,
  now = () => Date.now(),
}: {
  policy: BoundedRetryPolicy;
  signal?: AbortSignal;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onRetry?: (notice: RetryFailureNotice) => void;
  now?: () => number;
}): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(policy.maxAttempts));
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new RetryCancelledError();
    try {
      return await operation({ attempt, signal });
    } catch (error) {
      if (signal?.aborted || isRetryCancellation(error)) throw new RetryCancelledError();
      lastError = error;
      if (attempt >= maxAttempts) break;
      const delayMs = computeBackoffDelayMs(attempt, policy, random());
      const nextRunAtMs = now() + delayMs;
      onRetry?.({
        attempt: attempt + 1,
        maxAttempts,
        delayMs,
        nextRunAtMs,
        error: errorMessage(error),
      });
      await sleep(delayMs, signal);
    }
  }
  throw new RetryExhaustedError(maxAttempts, lastError);
}
