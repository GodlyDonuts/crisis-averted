"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { globeErrorBoundaryStateAfterError, type GlobeRootFailure } from "@/lib/layerErrorIsolation";

interface GlobeErrorBoundaryProps {
  children: ReactNode;
  onRenderFailure: (failure: GlobeRootFailure) => void;
}

interface GlobeErrorBoundaryState {
  failed: boolean;
  failure: GlobeRootFailure | null;
}

/**
 * Last-resort React boundary for unexpected render exceptions. Normal layer faults are handled
 * earlier by guarded preparation/application; this boundary exists so an unanticipated render
 * failure cannot blank the entire command center or be mistaken for a healthy globe.
 */
export class GlobeErrorBoundary extends Component<GlobeErrorBoundaryProps, GlobeErrorBoundaryState> {
  state: GlobeErrorBoundaryState = { failed: false, failure: null };

  static getDerivedStateFromError(error: unknown): GlobeErrorBoundaryState {
    return globeErrorBoundaryStateAfterError(error);
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    // The component stack is useful in development logs but is never serialized into workspace
    // state or presented as source evidence. The user-facing fallback receives the bounded message.
    console.error("Godseye globe render boundary caught a root rendering failure", error, info.componentStack);
    if (this.state.failure) this.props.onRenderFailure(this.state.failure);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-[#01040a] px-6 text-center">
          <div className="max-w-md rounded-sm border border-red-300/22 bg-red-400/[0.065] px-4 py-3">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-red-100/72">Globe rendering error trapped</div>
            <p className="mt-2 text-sm leading-relaxed text-red-50/62">
              {this.state.failure?.message ?? "Globe runtime rendering failed."} The command center is switching to the truthful non-WebGL fallback rather than blanking the application.
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
