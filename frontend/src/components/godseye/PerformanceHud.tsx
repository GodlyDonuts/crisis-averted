"use client";

import { Activity, AlertTriangle, Gauge, X } from "lucide-react";
import { useGlobeRenderStatus } from "@/hooks/useGlobeRenderStatus";
import type { GlobeRenderStatusStore } from "@/lib/globeRendering";
import type { GlobeRootFailure } from "@/lib/layerErrorIsolation";
import { SHARED_WEBGL_FAULT_LIMIT } from "@/lib/layerErrorIsolation";
import {
  MEMORY_CAVEAT,
  formatBinaryBytes,
  formatFps,
  formatInteger,
  formatMilliseconds,
  formatPerRendererFrame,
} from "@/lib/globePerformance";

interface PerformanceHudProps {
  renderStatusStore: GlobeRenderStatusStore;
  globeFailure?: GlobeRootFailure | null;
  onClose: () => void;
}

function MetricRow({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-white/[0.055] py-1 last:border-b-0">
      <span className="font-mono text-[8.5px] uppercase tracking-[0.14em] text-white/32">{label}</span>
      <span className={`text-right font-mono text-[9.5px] leading-snug ${warn ? "text-amber-100/78" : "text-white/70"}`}>{value}</span>
    </div>
  );
}

export function PerformanceHud({ renderStatusStore, globeFailure = null, onClose }: PerformanceHudProps) {
  const renderStatus = useGlobeRenderStatus(renderStatusStore);
  const telemetry = renderStatus?.performance ?? null;
  const frameWindow = telemetry?.frameWindow ?? null;
  const renderer = telemetry?.renderer ?? null;
  const memory = telemetry?.memory ?? null;
  const layerErrorCount = renderStatus?.layerErrorSummary.totalErrors ?? 0;

  return (
    <aside
      className="godseye-panel pointer-events-auto absolute bottom-[196px] right-3 z-40 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden"
      aria-label="Operator performance observability HUD"
    >
      <div className="flex items-center justify-between border-b border-white/8 px-3 py-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-3.5 w-3.5 text-cyan-100/62" />
          <div>
            <div className="font-mono text-[8.5px] uppercase tracking-[0.2em] text-white/34">Operator observability</div>
            <h2 className="text-[13px] font-semibold text-white/86">Performance HUD</h2>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-sm border border-white/10 text-white/42 transition hover:border-white/24 hover:text-white"
          aria-label="Close performance HUD"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="max-h-[min(29rem,calc(100vh-15rem))] overflow-y-auto px-3 py-2 godseye-scrollbar">
        {globeFailure ? (
          <div className="rounded-sm border border-red-300/22 bg-red-400/[0.065] px-2 py-2">
            <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-red-100/74">
              <AlertTriangle className="h-3.5 w-3.5" /> renderer root failure
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-red-50/64">{globeFailure.message}</p>
            <p className="mt-1 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.08em] text-red-100/42">
              Renderer telemetry is unavailable in the non-WebGL fallback; stale counters are cleared rather than shown as current zeros.
            </p>
          </div>
        ) : !renderStatus ? (
          <div className="rounded-sm border border-white/8 bg-white/[0.025] px-2 py-2 text-[10.5px] leading-relaxed text-white/48">
            Globe telemetry has not published yet. No frame rate, renderer counter, heap, or adaptive total is fabricated while the first measurement window is incomplete.
          </div>
        ) : (
          <>
            <section aria-label="Frame timing statistics">
              <div className="mb-1 flex items-center gap-1.5 font-mono text-[8.5px] uppercase tracking-[0.17em] text-cyan-100/48">
                <Activity className="h-3 w-3" /> frame cadence
              </div>
              {frameWindow ? (
                <>
                  <MetricRow label="Average cadence" value={formatFps(frameWindow.fps)} />
                  <MetricRow label="Mean frame" value={formatMilliseconds(frameWindow.meanMs)} />
                  <MetricRow label="p50 / p80 / p95" value={`${formatMilliseconds(frameWindow.p50Ms)} / ${formatMilliseconds(frameWindow.p80Ms)} / ${formatMilliseconds(frameWindow.p95Ms)}`} warn={frameWindow.p80Ms > 16.67 * 1.25} />
                  <MetricRow label="Max in window" value={formatMilliseconds(frameWindow.maxMs)} />
                  <MetricRow label="Window" value={`#${frameWindow.windowIndex} · ${frameWindow.frameCount} frames · ${frameWindow.warmupExcludedFrames} warmup excluded`} />
                </>
              ) : (
                <MetricRow label="Frame window" value={`incomplete · ${telemetry?.pendingFrames ?? 0} pending · ${telemetry?.warmupRemaining ?? 0} warmup remaining`} warn />
              )}
            </section>

            <section className="mt-2 border-t border-white/8 pt-2" aria-label="Renderer information">
              <div className="mb-1 font-mono text-[8.5px] uppercase tracking-[0.17em] text-cyan-100/48">renderer.info actual counters</div>
              {renderer?.available ? (
                <>
                  <MetricRow label="Draw calls" value={`${formatPerRendererFrame(renderer.drawCallsPerFrame)} · ${formatInteger(renderer.drawCalls)} interval`} />
                  <MetricRow label="Triangles" value={`${formatPerRendererFrame(renderer.trianglesPerFrame)} · ${formatInteger(renderer.triangles)} interval`} />
                  <MetricRow label="Points / lines" value={`${formatPerRendererFrame(renderer.pointsPerFrame)} / ${formatPerRendererFrame(renderer.linesPerFrame)}`} />
                  <MetricRow label="Renderer frames" value={renderer.framesInWindow === null ? "baseline only" : `${formatInteger(renderer.framesInWindow)} in interval`} />
                  <MetricRow label="Geometries / textures" value={`${formatInteger(renderer.geometries)} / ${formatInteger(renderer.textures)} objects`} />
                  <MetricRow label="Programs" value={formatInteger(renderer.programs)} />
                </>
              ) : (
                <MetricRow label="renderer.info" value="unavailable — no zero counters fabricated" warn />
              )}
            </section>

            <section className="mt-2 border-t border-white/8 pt-2" aria-label="Browser memory">
              <div className="mb-1 font-mono text-[8.5px] uppercase tracking-[0.17em] text-cyan-100/48">memory truthfulness</div>
              {memory?.available ? (
                <>
                  <MetricRow label="JS heap used" value={formatBinaryBytes(memory.usedBytes)} />
                  <MetricRow label="JS heap total / limit" value={`${formatBinaryBytes(memory.totalBytes)} / ${formatBinaryBytes(memory.limitBytes)}`} />
                </>
              ) : (
                <MetricRow label="JS heap" value="not exposed by this browser" />
              )}
              <MetricRow label="GPU memory" value="not portably exposed · no estimate shown" />
            </section>

            <section className="mt-2 border-t border-white/8 pt-2" aria-label="Adaptive rendering totals">
              <div className="mb-1 font-mono text-[8.5px] uppercase tracking-[0.17em] text-cyan-100/48">adaptive render state</div>
              <MetricRow label="Quality tier" value={`${renderStatus.qualityTier} active · runtime ${renderStatus.runtimeQualityTier} · ${renderStatus.detailLabel}`} warn={renderStatus.qualityTier !== "full"} />
              <MetricRow label="Adaptive objects" value={`${formatInteger(renderStatus.renderedTotal)} rendered · ${formatInteger(renderStatus.omittedTotal)} culled`} />
              <MetricRow label="Layer faults" value={layerErrorCount === 0 ? "none active" : `${layerErrorCount} isolated · ${renderStatus.layerErrorSummary.deactivatedLayerCount} layer/batch subjects deactivated`} warn={layerErrorCount > 0} />
              <MetricRow label="Pixel ratio" value={`${renderStatus.pixelRatio.toFixed(2)}×`} />
            </section>

            {renderStatus.layerErrors.length > 0 ? (
              <section className="mt-2 border-t border-amber-200/12 pt-2" aria-label="Active layer errors">
                <div className="mb-1 flex items-center gap-1.5 font-mono text-[8.5px] uppercase tracking-[0.17em] text-amber-100/56">
                  <AlertTriangle className="h-3 w-3" /> isolated layer errors
                </div>
                <div className="space-y-1">
                  {renderStatus.layerErrors.slice(0, 4).map((error) => (
                    <div key={error.key} className="rounded-sm border border-amber-200/14 bg-amber-300/[0.045] px-1.5 py-1 font-mono text-[8.5px] uppercase leading-relaxed tracking-[0.07em] text-amber-100/66">
                      {error.label} · {error.stage} · {error.sharedFailureDomain ? "shared primitive" : "isolated primitive"} · {error.message}
                    </div>
                  ))}
                  {renderStatus.layerErrors.length > 4 ? <div className="font-mono text-[8.5px] uppercase text-white/34">+{renderStatus.layerErrors.length - 4} more in source status</div> : null}
                </div>
              </section>
            ) : null}
          </>
        )}

        <div className="mt-2 border-t border-white/8 pt-2">
          <p className="font-mono text-[8px] uppercase leading-relaxed tracking-[0.075em] text-white/28">
            Fixed-window caveat: requestAnimationFrame deltas are browser cadence measurements, not GPU timings. Renderer counters aggregate the shared scene/postprocessing pipeline. {MEMORY_CAVEAT}
          </p>
          <p className="mt-1 font-mono text-[8px] uppercase leading-relaxed tracking-[0.075em] text-white/24">
            {SHARED_WEBGL_FAULT_LIMIT}
          </p>
        </div>
      </div>
    </aside>
  );
}
