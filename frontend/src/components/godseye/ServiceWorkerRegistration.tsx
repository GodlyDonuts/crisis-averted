"use client";

import { useEffect } from "react";
import { assetPath } from "@/lib/assets";

/**
 * Registers the generated static shell worker under the exact GitHub Pages base-path scope.
 * Registration failure is non-fatal and deliberately silent in the main interface: offline
 * shell continuity is an enhancement, never a claim that data writes or synchronization work.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    const scope = assetPath("/");
    const workerUrl = assetPath("/sw.js");
    let cancelled = false;
    void navigator.serviceWorker.register(workerUrl, { scope }).catch((error) => {
      if (!cancelled) console.info("God's Eye shell cache unavailable; continuing network-only", error);
    });
    return () => { cancelled = true; };
  }, []);
  return null;
}
