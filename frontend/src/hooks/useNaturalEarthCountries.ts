"use client";

import { useEffect, useState } from "react";
import { assetPath } from "@/lib/assets";
import type { NaturalEarthCountryFeature } from "@/lib/countryChoropleth";

export interface NaturalEarthCountriesState {
  features: NaturalEarthCountryFeature[] | null;
  loading: boolean;
  error: string | null;
}

/**
 * Loads the committed local Natural Earth artifact only. Browser runtime access to upstream
 * Natural Earth endpoints is deliberately forbidden by the provenance registry.
 */
export function useNaturalEarthCountries(): NaturalEarthCountriesState {
  const [state, setState] = useState<NaturalEarthCountriesState>({ features: null, loading: true, error: null });
  useEffect(() => {
    let cancelled = false;
    fetch(assetPath("/data/ne_110m_admin_0_countries.geojson"))
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((json) => {
        if (cancelled) return;
        const features = Array.isArray(json?.features) ? json.features as NaturalEarthCountryFeature[] : [];
        setState({ features, loading: false, error: features.length ? null : "Natural Earth artifact contains no country features" });
      })
      .catch((error) => {
        if (!cancelled) setState({ features: null, loading: false, error: error instanceof Error ? error.message : String(error) });
      });
    return () => { cancelled = true; };
  }, []);
  return state;
}
