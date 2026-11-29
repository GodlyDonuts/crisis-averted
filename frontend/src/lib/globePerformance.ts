/**
 * Pure performance-observability primitives for the Godseye globe.
 *
 * This module is deliberately free of React, three.js, wall-clock reads, and browser globals so
 * windowing, projection, and formatting behavior can be validated byte-for-byte in Node. It does
 * not estimate GPU memory: WebGL has no portable cross-browser GPU-memory counter, and the only
 * memory metrics modeled here are the nonstandard JavaScript heap fields exposed by some browsers.
 */

export const PERFORMANCE_WINDOW_FRAMES = 60;
export const PERFORMANCE_WARMUP_FRAMES = 30;

export const FRAME_TIMING_CAVEAT =
  "Frame statistics are fixed-window requestAnimationFrame deltas. They include browser scheduling/compositing effects and are not GPU pipeline timings.";
export const RENDERER_INFO_CAVEAT =
  "renderer.info counters aggregate every globe.gl/three.js pass in the single shared WebGL renderer, including postprocessing; interval averages are not per-layer attribution.";
export const MEMORY_CAVEAT =
  "JavaScript heap is shown only when performance.memory exists (mainly Chromium). WebGL exposes no portable GPU-memory counter, so no GPU-memory estimate is shown.";
export const PERFORMANCE_MEASUREMENT_CAVEATS = [
  FRAME_TIMING_CAVEAT,
  RENDERER_INFO_CAVEAT,
  MEMORY_CAVEAT,
] as const;

export interface FrameWindowStatistics {
  /** One-based count of completed measurement windows for this monitor instance. */
  windowIndex: number;
  /** Exact number of valid frame deltas in the completed fixed window. */
  frameCount: number;
  meanMs: number;
  p50Ms: number;
  p80Ms: number;
  p95Ms: number;
  maxMs: number;
  /** Derived as 1000 / meanMs; this is average cadence, not a direct vsync or GPU measurement. */
  fps: number;
  /** Valid warmup deltas consumed before window collection began. */
  warmupExcludedFrames: number;
}

export interface FrameWindowMonitorSnapshot {
  /** Valid non-positive/NaN deltas are rejected; this count contains accepted deltas only. */
  framesObserved: number;
  warmupRemaining: number;
  pendingFrames: number;
  completedWindows: number;
  lastWindow: FrameWindowStatistics | null;
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

/**
 * Fixed-window deterministic frame statistics. Warmup frames are consumed exactly once; invalid
 * deltas never enter a window. Given the same delta sequence, the same windows and statistics are
 * produced regardless of wall-clock timing.
 */
export class FrameWindowMonitor {
  private readonly windowFrames: number;
  private readonly warmupFrames: number;
  private framesObserved = 0;
  private pending: number[] = [];
  private completedWindows = 0;
  private lastWindow: FrameWindowStatistics | null = null;

  constructor(options: { windowFrames?: number; warmupFrames?: number } = {}) {
    this.windowFrames = Math.max(8, Math.floor(options.windowFrames ?? PERFORMANCE_WINDOW_FRAMES));
    this.warmupFrames = Math.max(0, Math.floor(options.warmupFrames ?? PERFORMANCE_WARMUP_FRAMES));
  }

  sample(deltaMs: number): FrameWindowStatistics | null {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return null;
    this.framesObserved += 1;
    if (this.framesObserved <= this.warmupFrames) return null;

    this.pending.push(deltaMs);
    if (this.pending.length < this.windowFrames) return null;

    const ordered = [...this.pending].sort((a, b) => a - b);
    const total = this.pending.reduce((sum, value) => sum + value, 0);
    const meanMs = total / this.pending.length;
    this.completedWindows += 1;
    this.lastWindow = {
      windowIndex: this.completedWindows,
      frameCount: this.pending.length,
      meanMs,
      p50Ms: percentile(ordered, 0.5),
      p80Ms: percentile(ordered, 0.8),
      p95Ms: percentile(ordered, 0.95),
      maxMs: ordered[ordered.length - 1],
      fps: meanMs > 0 ? 1000 / meanMs : 0,
      warmupExcludedFrames: this.warmupFrames,
    };
    this.pending = [];
    return this.lastWindow;
  }

  snapshot(): FrameWindowMonitorSnapshot {
    return {
      framesObserved: this.framesObserved,
      warmupRemaining: Math.max(0, this.warmupFrames - this.framesObserved),
      pendingFrames: this.pending.length,
      completedWindows: this.completedWindows,
      lastWindow: this.lastWindow,
    };
  }
}

function nonNegativeFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export interface RendererInfoInput {
  frame?: unknown;
  calls?: unknown;
  triangles?: unknown;
  points?: unknown;
  lines?: unknown;
  memory?: {
    geometries?: unknown;
    textures?: unknown;
  } | null;
  programs?: unknown;
}

export interface RendererInfoProjection {
  /** True when the essential renderer.info frame/call/triangle counters were numeric. */
  available: boolean;
  /** Current monotonic renderer.info frame counter, when exposed. */
  frameCounter: number | null;
  /** renderer.render invocations since the previous projection; null for an unprimed/reset baseline. */
  framesInWindow: number | null;
  /** Totals accumulated in renderer.info since the caller last reset it. */
  drawCalls: number | null;
  triangles: number | null;
  points: number | null;
  lines: number | null;
  /** Interval totals divided by framesInWindow; null when no renderer frame advanced. */
  drawCallsPerFrame: number | null;
  trianglesPerFrame: number | null;
  pointsPerFrame: number | null;
  linesPerFrame: number | null;
  /** three.js object counts. These are object totals, not bytes and not GPU-memory usage. */
  geometries: number | null;
  textures: number | null;
  programs: number | null;
}

/**
 * Projects raw renderer.info-shaped counters into truthful interval metrics. The caller owns
 * `renderer.info.autoReset` and reset timing; this projector only tracks the monotonic frame
 * counter baseline and never mutates the renderer.
 */
export function createRendererInfoProjector() {
  let previousFrameCounter: number | null = null;

  const project = (raw: RendererInfoInput): RendererInfoProjection => {
    const frameCounter = nonNegativeFinite(raw.frame);
    const drawCalls = nonNegativeFinite(raw.calls);
    const triangles = nonNegativeFinite(raw.triangles);
    const points = nonNegativeFinite(raw.points);
    const lines = nonNegativeFinite(raw.lines);

    let framesInWindow: number | null = null;
    if (frameCounter !== null) {
      if (previousFrameCounter !== null && frameCounter >= previousFrameCounter) {
        framesInWindow = frameCounter - previousFrameCounter;
      }
      previousFrameCounter = frameCounter;
    }

    const divide = (value: number | null): number | null => (
      value !== null && framesInWindow !== null && framesInWindow > 0 ? value / framesInWindow : null
    );

    let programs: number | null = null;
    if (Array.isArray(raw.programs)) programs = raw.programs.length;
    else programs = nonNegativeFinite(raw.programs);

    return {
      available: frameCounter !== null && drawCalls !== null && triangles !== null,
      frameCounter,
      framesInWindow,
      drawCalls,
      triangles,
      points,
      lines,
      drawCallsPerFrame: divide(drawCalls),
      trianglesPerFrame: divide(triangles),
      pointsPerFrame: divide(points),
      linesPerFrame: divide(lines),
      geometries: nonNegativeFinite(raw.memory?.geometries),
      textures: nonNegativeFinite(raw.memory?.textures),
      programs,
    };
  };

  return {
    project,
    /** Establish the renderer-frame baseline without emitting a window projection. */
    prime(raw: RendererInfoInput): void {
      previousFrameCounter = nonNegativeFinite(raw.frame);
    },
    /** Forget the baseline when a renderer is remounted. */
    reset(): void {
      previousFrameCounter = null;
    },
  };
}

export interface BrowserMemoryInput {
  usedJSHeapSize?: unknown;
  totalJSHeapSize?: unknown;
  jsHeapSizeLimit?: unknown;
}

export interface BrowserMemoryProjection {
  /** True when at least one nonstandard JavaScript heap field is present and numeric. */
  available: boolean;
  usedBytes: number | null;
  totalBytes: number | null;
  limitBytes: number | null;
  scope: "javascriptHeap" | "unavailable";
}

/** Projects only browser-exposed JavaScript heap fields. There is intentionally no GPU-memory field. */
export function projectBrowserMemory(raw: BrowserMemoryInput | null | undefined): BrowserMemoryProjection {
  const usedBytes = nonNegativeFinite(raw?.usedJSHeapSize);
  const totalBytes = nonNegativeFinite(raw?.totalJSHeapSize);
  const limitBytes = nonNegativeFinite(raw?.jsHeapSizeLimit);
  const available = usedBytes !== null || totalBytes !== null || limitBytes !== null;
  return {
    available,
    usedBytes,
    totalBytes,
    limitBytes,
    scope: available ? "javascriptHeap" : "unavailable",
  };
}

export interface GlobePerformanceTelemetry {
  frameWindow: FrameWindowStatistics | null;
  framesObserved: number;
  warmupRemaining: number;
  pendingFrames: number;
  completedWindows: number;
  renderer: RendererInfoProjection | null;
  memory: BrowserMemoryProjection;
  caveats: readonly string[];
}

export interface RendererInfoCarrier {
  info?: {
    render?: {
      frame?: unknown;
      calls?: unknown;
      triangles?: unknown;
      points?: unknown;
      lines?: unknown;
    };
    memory?: {
      geometries?: unknown;
      textures?: unknown;
    } | null;
    programs?: unknown;
    reset?: unknown;
  };
}

/** Adapt the three.js renderer.info shape into the pure flat projection input without retaining renderer objects. */
export function rendererInfoInputFrom(renderer: RendererInfoCarrier): RendererInfoInput {
  const render = renderer.info?.render;
  return {
    frame: render?.frame,
    calls: render?.calls,
    triangles: render?.triangles,
    points: render?.points,
    lines: render?.lines,
    memory: renderer.info?.memory ?? null,
    programs: renderer.info?.programs,
  };
}

function resetRendererInfo(renderer: RendererInfoCarrier): void {
  if (typeof renderer.info?.reset === "function") renderer.info.reset();
}

/** Initial truthful telemetry: counters are absent until the first complete post-warmup fixed window. */
export function primeRendererInfoTelemetry(
  renderer: RendererInfoCarrier,
  projector: ReturnType<typeof createRendererInfoProjector>,
): GlobePerformanceTelemetry {
  projector.prime(rendererInfoInputFrom(renderer));
  resetRendererInfo(renderer);
  return {
    frameWindow: null,
    framesObserved: 0,
    warmupRemaining: PERFORMANCE_WARMUP_FRAMES,
    pendingFrames: 0,
    completedWindows: 0,
    renderer: null,
    memory: projectBrowserMemory(null),
    caveats: PERFORMANCE_MEASUREMENT_CAVEATS,
  };
}

/**
 * Update telemetry from deterministic frame-window state. Renderer counters are projected and reset
 * only when a fixed window completes; because `info.autoReset` is disabled by the caller, the interval
 * totals then cover exactly that completed window. Incomplete windows never fabricate partial FPS or
 * per-frame renderer averages.
 */
export function sampleRendererInfoTelemetry(
  renderer: RendererInfoCarrier,
  current: GlobePerformanceTelemetry,
  projector: ReturnType<typeof createRendererInfoProjector>,
  monitor: FrameWindowMonitorSnapshot,
  completedWindow: FrameWindowStatistics | null,
  memoryProbe: () => BrowserMemoryProjection,
): GlobePerformanceTelemetry {
  let rendererProjection = current.renderer;
  let memory = current.memory;
  if (completedWindow) {
    try {
      rendererProjection = projector.project(rendererInfoInputFrom(renderer));
    } finally {
      resetRendererInfo(renderer);
    }
    memory = memoryProbe();
  }
  return {
    frameWindow: completedWindow ?? current.frameWindow,
    framesObserved: monitor.framesObserved,
    warmupRemaining: monitor.warmupRemaining,
    pendingFrames: monitor.pendingFrames,
    completedWindows: monitor.completedWindows,
    renderer: rendererProjection,
    memory,
    caveats: PERFORMANCE_MEASUREMENT_CAVEATS,
  };
}

function fixed(value: number, digits: number): string {
  const rounded = value.toFixed(digits);
  return rounded === `-${(0).toFixed(digits)}` ? (0).toFixed(digits) : rounded;
}

/** Locale-independent integer formatting used by the HUD and deterministic validation. */
export function formatInteger(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "n/a";
  const negative = value < 0;
  const digits = String(Math.abs(Math.round(value)));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}`;
}

export function formatMilliseconds(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? "n/a" : `${fixed(value, digits)} ms`;
}

export function formatFps(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? "n/a" : `${fixed(value, digits)} fps`;
}

export function formatPerRendererFrame(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "n/a" : `${fixed(value, value >= 100 ? 0 : 1)}/renderer frame`;
}

/** Binary byte formatting; explicitly labeled as JS heap by callers rather than memory generically. */
export function formatBinaryBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "n/a";
  if (value >= 1024 ** 3) return `${fixed(value / (1024 ** 3), 2)} GiB`;
  if (value >= 1024 ** 2) return `${fixed(value / (1024 ** 2), 1)} MiB`;
  if (value >= 1024) return `${fixed(value / 1024, 1)} KiB`;
  return `${Math.round(value)} B`;
}
