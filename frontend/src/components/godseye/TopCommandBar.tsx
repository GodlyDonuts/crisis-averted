"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, Crosshair, Globe2, Link2, Menu, Pause, Play, Radio, RefreshCw, Satellite, Search } from "lucide-react";
import type { ConflictSummary } from "@/types/conflict";
import type { OperatorShareFeedback } from "@/hooks/useOperatorUrlStateSync";
import { MAX_OPERATOR_QUERY_LENGTH } from "@/lib/operatorUrlState";
import type { GodEyeVisualMode } from "./GodEyeGlobe";
import type { IntelligenceContinuityClassification } from "@/lib/intelligenceContinuity";
import { formatCompact, formatRelativeTime } from "@/lib/conflictData";

interface TopCommandBarProps {
  summary: ConflictSummary;
  source: "live" | "fallback" | null;
  loading: boolean;
  refreshing: boolean;
  paused: boolean;
  lastUpdated: number | null;
  continuity?: IntelligenceContinuityClassification;
  query: string;
  visualMode: GodEyeVisualMode;
  onQueryChange: (query: string) => void;
  onVisualModeChange: (mode: GodEyeVisualMode) => void;
  onRefresh: () => void;
  onTogglePause: () => void;
  sourcePanelOpen: boolean;
  onToggleSourcePanel: () => void;
  onCopyPermalink: () => void;
  shareFeedback: OperatorShareFeedback | null;
}

function useUtcClock(): string {
  const [time, setTime] = useState("--:--:--");
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setTime(now.toISOString().slice(11, 19));
    };
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, []);
  return time;
}

export default function TopCommandBar({
  summary,
  source,
  loading,
  refreshing,
  paused,
  lastUpdated,
  continuity,
  query,
  visualMode,
  onQueryChange,
  onVisualModeChange,
  onRefresh,
  onTogglePause,
  sourcePanelOpen,
  onToggleSourcePanel,
  onCopyPermalink,
  shareFeedback,
}: TopCommandBarProps) {
  const utcTime = useUtcClock();
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const [draftQuery, setDraftQuery] = useState(query);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    // Permalink/browser-hash restoration is an external query mutation; both search
    // inputs must truthfully reflect it rather than retaining a stale local draft.
    // The zero timeout keeps this external synchronization out of the synchronous
    // render/effect cascade while remaining imperceptible to the operator.
    const timeout = window.setTimeout(() => {
      setDraftQuery((current) => (current === query ? current : query));
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    if (draftQuery === query) return undefined;
    const timeout = window.setTimeout(() => onQueryChange(draftQuery), 250);
    return () => window.clearTimeout(timeout);
  }, [draftQuery, query, onQueryChange]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (window.innerWidth < 1024) {
          setMobileMenuOpen(true);
          window.setTimeout(() => mobileSearchRef.current?.focus(), 40);
        } else {
          searchRef.current?.focus();
        }
      }
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header className="pointer-events-auto absolute left-0 right-0 top-0 z-40 border-b border-amber-300/10 bg-[#02060d]/78 backdrop-blur-xl">
      <div className="grid h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-4 lg:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-full border border-amber-300/30 bg-amber-400/10 shadow-[0_0_22px_rgba(214,168,79,0.1)]">
            <Crosshair className="h-5 w-5 text-amber-200" strokeWidth={1.7} />
            <span className="absolute inset-0 rounded-full border border-amber-200/10" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-sm font-semibold tracking-[0.28em] text-white sm:text-base">GOD&apos;S EYE</h1>
              <span title={continuity ? `${continuity.label}: ${continuity.summary}` : undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] ${continuity?.tone === "current" || (!continuity && source === "live") ? "border-emerald-300/25 bg-emerald-400/10 text-emerald-200" : continuity?.tone === "error" ? "border-red-300/28 bg-red-400/10 text-red-200" : continuity?.tone === "info" ? "border-cyan-300/25 bg-cyan-400/10 text-cyan-100" : "border-amber-300/25 bg-amber-400/10 text-amber-200"}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${continuity?.tone === "current" || (!continuity && source === "live") ? "bg-emerald-300" : continuity?.tone === "error" ? "bg-red-300" : continuity?.tone === "info" ? "bg-cyan-300" : "bg-amber-300"} ${loading ? "animate-pulse" : ""}`} />
                {continuity?.shortLabel ?? (source === "live" ? "Live" : source === "fallback" ? "Retained" : "Init")}
              </span>
            </div>
            <p className="mt-0.5 hidden truncate font-mono text-[10px] uppercase tracking-[0.22em] text-amber-100/38 sm:block">
              PUBLIC OSINT · NOT FOR OPERATIONAL USE
            </p>
          </div>
        </div>

        <div className="hidden items-center justify-center gap-5 font-mono text-[11px] uppercase tracking-[0.16em] text-white/48 md:flex">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-amber-200/70" />
            <span>{formatCompact(summary.totalEvents)} incidents</span>
          </div>
          <div className="text-red-200/78">{formatCompact(summary.criticalEvents)} critical</div>
          <div>{formatCompact(summary.activeTheaters)} theaters</div>
          <div className="text-amber-100/70">UTC {utcTime}</div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <label className="relative hidden w-[280px] items-center lg:flex">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-amber-100/35" />
            <input
              ref={searchRef}
              value={draftQuery}
              maxLength={MAX_OPERATOR_QUERY_LENGTH}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder="Search incidents, countries or theaters…"
              className="h-10 w-full rounded-sm border border-amber-200/12 bg-white/[0.035] pl-9 pr-14 font-mono text-xs text-white outline-none transition placeholder:text-white/25 focus:border-amber-200/35 focus:bg-amber-400/[0.055]"
            />
            <kbd className="pointer-events-none absolute right-2 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-white/35">Ctrl K</kbd>
          </label>

          <div className="hidden overflow-hidden rounded-sm border border-white/10 sm:flex">
            <button
              type="button"
              onClick={() => onVisualModeChange("cinematic")}
              className={`flex h-10 items-center gap-2 px-3 font-mono text-[11px] uppercase tracking-[0.14em] transition ${visualMode === "cinematic" ? "bg-amber-300/16 text-amber-100" : "bg-white/[0.025] text-white/42 hover:text-white/70"}`}
              title="Operational day/night Earth"
            >
              <Globe2 className="h-4 w-4" />
              Operational
            </button>
            <button
              type="button"
              onClick={() => onVisualModeChange("satellite")}
              className={`flex h-10 items-center gap-2 border-l border-white/10 px-3 font-mono text-[11px] uppercase tracking-[0.14em] transition ${visualMode === "satellite" ? "bg-amber-300/16 text-amber-100" : "bg-white/[0.025] text-white/42 hover:text-white/70"}`}
              title="Satellite imagery mode"
            >
              <Satellite className="h-4 w-4" />
              Sat
            </button>
          </div>

          <button
            type="button"
            onClick={onCopyPermalink}
            aria-label="Copy shareable permalink for the current public workspace state"
            aria-describedby="permalink-state-description"
            title="Copy permalink — restores view, search/filters, panels and playback frame; camera is included when drift is paused. Secret-like search text is withheld."
            className="flex h-10 w-10 items-center justify-center rounded-sm border border-white/10 bg-white/[0.03] text-white/55 transition hover:border-amber-200/25 hover:text-amber-100"
          >
            <Link2 className="h-4 w-4" />
          </button>
          <span id="permalink-state-description" className="sr-only">
            Copies a link whose URL hash restores public visual, layer, filter, panel, playback-frame, refresh-pause, and paused-drift camera state. It contains no credentials; search text that looks secret-shaped is withheld.
          </span>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-expanded={mobileMenuOpen}
            aria-label="Open mobile command menu"
            className={`flex h-10 w-10 items-center justify-center rounded-sm border transition lg:hidden ${mobileMenuOpen ? "border-amber-200/30 bg-amber-300/[0.1] text-amber-100" : "border-white/10 bg-white/[0.03] text-white/55 hover:border-amber-200/25 hover:text-amber-100"}`}
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            aria-pressed={paused}
            aria-label={paused ? "Resume automatic intelligence refresh" : "Pause automatic intelligence refresh"}
            className={`flex h-10 w-10 items-center justify-center rounded-sm border transition ${paused ? "border-amber-200/30 bg-amber-300/[0.1] text-amber-100" : "border-white/10 bg-white/[0.03] text-white/55 hover:border-amber-200/25 hover:text-amber-100"}`}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="flex h-10 w-10 items-center justify-center rounded-sm border border-white/10 bg-white/[0.03] text-white/55 transition hover:border-amber-200/25 hover:text-amber-100"
            title={lastUpdated ? `Last updated ${formatRelativeTime(lastUpdated)} · manual bounded retry; never overlaps in-flight requests` : "Manual bounded retry of snapshot and live conflict refresh; never overlaps in-flight requests"}
            aria-label="Refresh intelligence with bounded manual retry"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={onToggleSourcePanel}
            className={`hidden h-10 items-center gap-2 rounded-sm border px-3 font-mono text-[10px] uppercase tracking-[0.18em] transition xl:flex ${sourcePanelOpen ? "border-amber-200/30 bg-amber-300/[0.1] text-amber-100" : "border-amber-200/12 bg-amber-300/[0.055] text-amber-100/62 hover:text-amber-50"}`}
          >
            <Radio className="h-3.5 w-3.5" />
            Public intel
          </button>
        </div>
      </div>

      {shareFeedback ? (
        <div
          role={shareFeedback.kind === "error" ? "alert" : "status"}
          className={`absolute right-3 top-[calc(100%+0.5rem)] z-50 w-[min(34rem,calc(100vw-1.5rem))] rounded-sm border px-3 py-2 font-mono text-[10px] uppercase leading-relaxed tracking-[0.13em] backdrop-blur-md ${shareFeedback.kind === "error" ? "border-red-300/24 bg-red-400/10 text-red-100/82" : "border-emerald-300/20 bg-emerald-400/10 text-emerald-100/78"}`}
        >
          {shareFeedback.message}
        </div>
      ) : null}

      {mobileMenuOpen && (
        <div className="godseye-panel absolute right-3 top-[4.35rem] z-50 w-[min(20rem,calc(100vw-1.5rem))] p-3 lg:hidden" role="menu" aria-label="Mobile command controls">
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-amber-100/35" />
            <input
              ref={mobileSearchRef}
              value={draftQuery}
              maxLength={MAX_OPERATOR_QUERY_LENGTH}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder="Search incidents or theaters…"
              className="h-10 w-full rounded-sm border border-amber-200/12 bg-white/[0.035] pl-9 pr-3 font-mono text-xs text-white outline-none placeholder:text-white/25 focus:border-amber-200/35"
            />
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Globe rendering mode">
            <button type="button" onClick={() => onVisualModeChange("cinematic")} aria-pressed={visualMode === "cinematic"} className={`flex h-9 items-center justify-center gap-2 rounded-sm border font-mono text-[10px] uppercase tracking-[0.14em] ${visualMode === "cinematic" ? "border-amber-200/30 bg-amber-300/[0.12] text-amber-100" : "border-white/10 text-white/46"}`}>
              <Globe2 className="h-3.5 w-3.5" /> Operational
            </button>
            <button type="button" onClick={() => onVisualModeChange("satellite")} aria-pressed={visualMode === "satellite"} className={`flex h-9 items-center justify-center gap-2 rounded-sm border font-mono text-[10px] uppercase tracking-[0.14em] ${visualMode === "satellite" ? "border-amber-200/30 bg-amber-300/[0.12] text-amber-100" : "border-white/10 text-white/46"}`}>
              <Satellite className="h-3.5 w-3.5" /> Satellite
            </button>
          </div>
          <p className="mt-3 font-mono text-[9px] uppercase leading-relaxed tracking-[0.14em] text-white/30">
            UTC {utcTime} · {formatCompact(summary.totalEvents)} incidents · {formatCompact(summary.criticalEvents)} critical
          </p>
          <p className="mt-2 border-t border-white/8 pt-2 font-mono text-[9px] uppercase leading-relaxed tracking-[0.13em] text-white/34">
            The link control copies public workspace state in the URL hash, including visible search text unless it looks secret-shaped. Camera is included only when drift is paused.
          </p>
        </div>
      )}
    </header>
  );
}
