import type { GodEyeRegistryLayerId, GlobePrimitiveKind } from "./layerRegistry";

/**
 * Deterministic layer-error isolation model for the globe.
 *
 * The model distinguishes guarded data preparation and imperative layer application from the
 * underlying WebGL failure domain. It deliberately does not claim per-layer GPU isolation: one
 * globe instance has one three.js scene, renderer, and WebGL context, and globe.gl also shares
 * several primitive buffers across semantic layers.
 */
export type LayerIsolationStage =
  | "data-preparation"
  | "layer-application"
  | "shared-primitive-application"
  | "initialization";

export const AUTOMATIC_LAYER_RECOVERY =
  "Retries automatically when this layer's inputs, toggle state, quality tier, or globe instance changes; independent layers continue rendering.";

export const SHARED_PRIMITIVE_RECOVERY =
  "The complete shared primitive batch is cleared rather than risking a poisoned partial render, then retried when inputs, toggles, quality, or the globe instance change. Semantic layers sharing that primitive can be hidden together; this is not per-layer WebGL fault isolation.";

export const SHARED_WEBGL_FAULT_LIMIT =
  "True per-layer WebGL fault isolation is impossible in this architecture: all visual layers render into one three.js scene, one WebGLRenderer/context, and several shared globe.gl primitive buffers. The implemented isolation is limited to guarded data preparation plus guarded imperative application. A caught layer fault clears/deactivates the smallest truthful primitive batch and retries on the next input, toggle, quality change, or remount; GPU context loss, driver failure, shader corruption, or renderer corruption remains a root failure domain.";

export interface GodEyeLayerErrorState {
  /** Stable idempotency key, normally `<layerId>:<stage>`. */
  key: string;
  /** Operator-facing layer or shared-primitive subject. Render-account ids are used where one exists. */
  layerId: string;
  /** Closest registry semantic layer when one exists; null for explicit shared-primitive failure domains. */
  registryLayerId: GodEyeRegistryLayerId | null;
  label: string;
  primitive: GlobePrimitiveKind;
  stage: LayerIsolationStage;
  /** Sanitized, bounded message. Raw objects, stacks, URLs with credentials, and control characters are never retained. */
  message: string;
  /** Whether the layer/primitive batch is withheld for the current input generation. */
  deactivated: boolean;
  /** Whether other semantic layers share the same primitive/application batch. */
  sharedFailureDomain: boolean;
  recovery: string;
}

export interface LayerErrorInput {
  layerId: string;
  registryLayerId?: GodEyeRegistryLayerId | null;
  label: string;
  primitive: GlobePrimitiveKind;
  stage: LayerIsolationStage;
  error: unknown;
  deactivated?: boolean;
  sharedFailureDomain?: boolean;
  recovery?: string;
}

/** Sanitize unknown exception text without pretending that exception text is structured evidence. */
export function normalizeLayerErrorMessage(error: unknown, maximumLength = 180): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "unknown error";
  const withoutControls = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const withoutWhitespaceRuns = withoutControls.replace(/\s+/g, " ").trim();
  const bounded = withoutWhitespaceRuns || "unknown error";
  const cap = Math.max(24, Math.floor(maximumLength));
  return bounded.length > cap ? `${bounded.slice(0, cap - 1)}…` : bounded;
}

export function layerErrorKey(layerId: string, stage: LayerIsolationStage): string {
  return `${layerId}:${stage}`;
}

export function createLayerErrorState(input: LayerErrorInput): GodEyeLayerErrorState {
  const sharedFailureDomain = input.sharedFailureDomain === true;
  return {
    key: layerErrorKey(input.layerId, input.stage),
    layerId: input.layerId,
    registryLayerId: input.registryLayerId ?? null,
    label: input.label,
    primitive: input.primitive,
    stage: input.stage,
    message: normalizeLayerErrorMessage(input.error),
    deactivated: input.deactivated !== false,
    sharedFailureDomain,
    recovery: input.recovery ?? (sharedFailureDomain ? SHARED_PRIMITIVE_RECOVERY : AUTOMATIC_LAYER_RECOVERY),
  };
}

/** Idempotently insert or replace one error by key while preserving deterministic first-seen ordering. */
export function upsertLayerError(
  errors: readonly GodEyeLayerErrorState[],
  next: GodEyeLayerErrorState,
): GodEyeLayerErrorState[] {
  const index = errors.findIndex((error) => error.key === next.key);
  if (index === -1) return [...errors, next];
  const current = errors[index];
  if (
    current.layerId === next.layerId
    && current.registryLayerId === next.registryLayerId
    && current.label === next.label
    && current.primitive === next.primitive
    && current.stage === next.stage
    && current.message === next.message
    && current.deactivated === next.deactivated
    && current.sharedFailureDomain === next.sharedFailureDomain
    && current.recovery === next.recovery
  ) {
    return [...errors];
  }
  return errors.map((error, itemIndex) => (itemIndex === index ? next : error));
}

export function removeLayerError(
  errors: readonly GodEyeLayerErrorState[],
  key: string,
): GodEyeLayerErrorState[] {
  return errors.some((error) => error.key === key) ? errors.filter((error) => error.key !== key) : [...errors];
}

/** Merge deterministic collections in argument order; duplicate keys are replaced by the later collection. */
export function mergeLayerErrorCollections(
  ...collections: readonly (readonly GodEyeLayerErrorState[])[]
): GodEyeLayerErrorState[] {
  let merged: GodEyeLayerErrorState[] = [];
  for (const collection of collections) {
    for (const error of collection) merged = upsertLayerError(merged, error);
  }
  return merged;
}

export interface LayerErrorIsolationSummary {
  totalErrors: number;
  deactivatedLayerCount: number;
  dataPreparationErrors: number;
  layerApplicationErrors: number;
  sharedPrimitiveApplicationErrors: number;
  initializationErrors: number;
  sharedFailureDomainErrors: number;
  isolatedLayerErrors: number;
}

export function summarizeLayerErrorIsolation(errors: readonly GodEyeLayerErrorState[]): LayerErrorIsolationSummary {
  const deactivated = new Set<string>();
  let dataPreparationErrors = 0;
  let layerApplicationErrors = 0;
  let sharedPrimitiveApplicationErrors = 0;
  let initializationErrors = 0;
  let sharedFailureDomainErrors = 0;
  for (const error of errors) {
    if (error.deactivated) deactivated.add(error.layerId);
    if (error.stage === "data-preparation") dataPreparationErrors += 1;
    if (error.stage === "layer-application") layerApplicationErrors += 1;
    if (error.stage === "shared-primitive-application") sharedPrimitiveApplicationErrors += 1;
    if (error.stage === "initialization") initializationErrors += 1;
    if (error.sharedFailureDomain) sharedFailureDomainErrors += 1;
  }
  return {
    totalErrors: errors.length,
    deactivatedLayerCount: deactivated.size,
    dataPreparationErrors,
    layerApplicationErrors,
    sharedPrimitiveApplicationErrors,
    initializationErrors,
    sharedFailureDomainErrors,
    isolatedLayerErrors: errors.length - sharedFailureDomainErrors,
  };
}

export type GlobeRootFailureKind = "webgl-unavailable" | "initialization-error" | "runtime-error";

export interface GlobeRootFailure {
  kind: GlobeRootFailureKind;
  message: string;
}

export function createGlobeRootFailure(kind: GlobeRootFailureKind, error?: unknown): GlobeRootFailure {
  if (kind === "webgl-unavailable") {
    return {
      kind,
      message: "WebGL/WebGL2 context creation is unavailable in this browser or GPU configuration.",
    };
  }
  const prefix = kind === "initialization-error" ? "Globe initialization failed" : "Globe runtime rendering failed";
  return {
    kind,
    message: `${prefix}: ${normalizeLayerErrorMessage(error, 220)}`,
  };
}

/** Pure state transition used by the React error boundary; validation can test it without a DOM renderer. */
export function globeErrorBoundaryStateAfterError(error: unknown): { failed: true; failure: GlobeRootFailure } {
  return {
    failed: true,
    failure: createGlobeRootFailure("runtime-error", error),
  };
}

export interface GuardedObjectMethodsOptions {
  /** Method whose successful application begins a recovered generation, normally a `*Data` setter. */
  dataMethod: PropertyKey;
  /** Method used to clear the smallest truthful primitive batch after a synchronous application failure. */
  clearMethod: PropertyKey;
  onSuccess: () => void;
  /** Primary synchronous fault plus cleanup failure when the primitive batch could not be cleared. */
  onFailure: (error: unknown, cleanupError?: unknown) => void;
}

/**
 * Guard synchronous imperative methods on a chainable object without changing its public type.
 * This is intentionally small and honest: it catches synchronous accessor/application exceptions
 * only. Callbacks invoked later by the renderer, asynchronous GPU work, context loss, and driver
 * failures are outside this guard and remain root/shared failure domains. If a method fails the
 * primitive batch is cleared and the original object is returned so the rest of the chain cannot
 * crash the globe React tree.
 */
export function guardObjectMethods<T extends object>(
  target: T,
  options: GuardedObjectMethodsOptions,
): T {
  const invokeClear = () => {
    const clear = Reflect.get(target, options.clearMethod);
    if (typeof clear === "function") Reflect.apply(clear, target, [[]]);
  };
  let proxy: T = target;
  proxy = new Proxy(target, {
    get(object, property, receiver) {
      const value = Reflect.get(object, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        try {
          const result = Reflect.apply(value, object, args);
          if (property === options.dataMethod) options.onSuccess();
          // globe.gl accessors are chainable and usually return the root instance. Preserve the
          // proxy across the whole chain: otherwise only the first data setter would be guarded.
          return result === object ? proxy : result;
        } catch (error) {
          let cleanupError: unknown = null;
          try {
            invokeClear();
          } catch (caughtCleanupError) {
            cleanupError = caughtCleanupError;
          }
          options.onFailure(error, cleanupError);
          return proxy;
        }
      };
    },
  });
  return proxy;
}

export interface GlobeFallbackCopy {
  title: string;
  eyebrow: string;
  detail: string;
}

/** Truthful fallback copy: a non-WebGL projection is never described as a recovered GPU globe. */
export function globeFallbackCopy(failure: GlobeRootFailure | null): GlobeFallbackCopy {
  if (!failure || failure.kind === "webgl-unavailable") {
    return {
      title: "Non-WebGL operations view",
      eyebrow: "GPU globe unavailable",
      detail: "The projected incident lattice below is the non-WebGL fallback. It preserves source/filter state and exact-count inspection, but it is not a WebGL globe and no renderer state is fabricated.",
    };
  }
  const cause = failure.kind === "initialization-error" ? "Globe initialization failed" : "Globe runtime rendering failed";
  return {
    title: "Fallback operations view",
    eyebrow: cause,
    detail: `${failure.message}. The projected incident lattice below is a truthful non-WebGL fallback, not the failed GPU globe; initialization/runtime errors are surfaced rather than silently swallowed.`,
  };
}
