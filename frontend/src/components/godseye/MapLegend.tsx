import { HandHeart, Plane, Radar, Ship, Signal, Leaf, Newspaper, Satellite, Rocket } from "lucide-react";
import { SEVERITY_META } from "@/lib/conflictData";
import type { LayerFreshnessStatusMap } from "@/lib/snapshotFreshness";
import type { GlobeRenderStatusStore } from "@/lib/globeRendering";
import { useGlobeRenderStatus } from "@/hooks/useGlobeRenderStatus";
import { INCIDENT_CLUSTER_BAND_LABEL, INCIDENT_CLUSTER_RADIUS_BINDING, INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD } from "@/lib/incidentClustering";
import { INCIDENT_HEATMAP_WEIGHT_BINDING, INCIDENT_RADIUS_BINDING, NON_INCIDENT_SPATIAL_SEMANTICS, SPATIAL_PRECISION_LEGEND_ENTRIES } from "@/lib/spatialPrecision";
import { COUNTRY_CHOROPLETH_BREAKS, COUNTRY_CHOROPLETH_COLOR_BINDING, NATURAL_EARTH_NEUTRALITY_NOTICE } from "@/lib/countryChoropleth";

function Swatch({ color, shape = "round" }: { color: string; shape?: "round" | "square" | "hex" }) {
  const radius = shape === "round" ? "999px" : shape === "hex" ? "2px" : "1px";
  return <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 border border-black/50" style={{ backgroundColor: color, borderRadius: radius, transform: shape === "hex" ? "rotate(30deg)" : undefined }} />;
}

function LineGlyph({ color, style = "solid" }: { color: string; style?: "solid" | "dashed" | "dotted" }) {
  return <span aria-hidden="true" className="inline-block w-7 shrink-0 border-t-2" style={{ borderColor: color, borderTopStyle: style }} />;
}

function LegendRow({ children, text }: { children: React.ReactNode; text: string }) {
  return (
    <div className="flex items-start gap-2">
      <span className="flex h-4 w-7 shrink-0 items-center justify-center">{children}</span>
      <span className="min-w-0 flex-1 leading-snug">{text}</span>
    </div>
  );
}

const precisionOrder = ["point", "local-25km", "locality-centroid", "district", "province", "linear-fuzzy", "country", "offshore-airspace", "coarse", "unknown"] as const;

function precisionGlyph(treatment: string) {
  if (treatment === "solid-point") return <Swatch color="#F0E442" />;
  if (treatment === "solid-uncertainty-ring") return <span aria-hidden="true" className="inline-block h-3.5 w-3.5 rounded-full border-2 border-[#F0C36D]" />;
  if (treatment === "reference-reticle") return <span aria-hidden="true" className="font-mono text-[13px] leading-none text-[#F0C36D]">⌖</span>;
  return <LineGlyph color="#F0C36D" style={treatment === "dotted-fuzzy-ring" ? "dotted" : "dashed"} />;
}

export function MapLegend({
  freshnessSummary = null,
  layerFreshness = null,
  renderStatusStore = null,
}: {
  freshnessSummary?: string | null;
  layerFreshness?: LayerFreshnessStatusMap | null;
  renderStatusStore?: GlobeRenderStatusStore | null;
}) {
  const renderStatus = useGlobeRenderStatus(renderStatusStore);
  const uncertaintyAccount = renderStatus?.accounts.incidentUncertainty ?? null;
  const incidentAccount = renderStatus?.accounts.incidents ?? null;
  const countryAccount = renderStatus?.accounts.countryChoropleth ?? null;
  const precisionEntries = precisionOrder.map((key) => SPATIAL_PRECISION_LEGEND_ENTRIES.find((entry) => entry.precisionClass === key)).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  const legendBody = (
    <>
      <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-amber-100/42">Binding cartographic legend</p>
      <p className="mt-1 font-mono text-[8px] normal-case leading-relaxed tracking-[0.04em] text-white/38">
        Every channel below is binding. Coordinates are preserved exactly in inspection; rings, reticles, and reference glyphs describe spatial meaning, never incident footprints unless explicitly measured.
      </p>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Incident visual channels">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Conflict incidents — channels</p>
        <div className="mt-1.5 space-y-1 font-mono text-[9px] uppercase tracking-[0.07em] text-white/54">
          {Object.values(SEVERITY_META).map((severity) => (
            <LegendRow key={severity.label} text={`${severity.color} solid core color = ${severity.label} severity only`}>
              <Swatch color={severity.color} />
            </LegendRow>
          ))}
          <LegendRow text={`radius ${INCIDENT_RADIUS_BINDING.min.toFixed(3)}–${INCIDENT_RADIUS_BINDING.max.toFixed(3)} = ${INCIDENT_RADIUS_BINDING.variable}; ${INCIDENT_RADIUS_BINDING.formula}; spatial precision coefficient 0`}>
            <span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-full bg-white/70 shadow-[8px_0_0_2px_rgba(255,255,255,0.35)]" />
          </LegendRow>
          <LegendRow text="incident altitude = 0.012 + intensity × 0.006 globe-radius units; intensity is the disclosed heuristic salience composite; spatial precision contributes exactly 0">
            <span aria-hidden="true" className="inline-block h-3 w-px bg-white/65 shadow-[0_-3px_0_1px_rgba(255,255,255,0.45)]" />
          </LegendRow>
          <LegendRow text={`${INCIDENT_HEATMAP_WEIGHT_BINDING}; amber monochrome brightness = density only, never severity or footprint`}>
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-full bg-[radial-gradient(circle,rgba(255,244,214,0.9),rgba(226,183,94,0.35),transparent)]" />
          </LegendRow>
          <p className="border-t border-white/8 pt-1 font-mono text-[7px] normal-case leading-relaxed tracking-[0.03em] text-white/34">
            Exact intensity input: {INCIDENT_RADIUS_BINDING.intensityFormula}
          </p>
        </div>
      </section>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Country evidence choropleth scale">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Country evidence choropleth — exact count-only scale</p>
        <div className="mt-1.5 space-y-1 font-mono text-[8px] uppercase leading-snug tracking-[0.055em] text-white/50">
          {COUNTRY_CHOROPLETH_BREAKS.map((item) => (
            <LegendRow key={item.label} text={`${item.label} exact spatially attributable incidents · ${item.color}`}>
              <Swatch color={item.color} shape="square" />
            </LegendRow>
          ))}
          <LegendRow text="fixed flat altitude 0.0022; transparent sides; constant stroke/alpha; hover highlight is interaction-only and encodes no data">
            <span aria-hidden="true" className="inline-block h-3 w-3 border border-[#cde0eb]/40 bg-[#1f3e6e]/40" />
          </LegendRow>
        </div>
        <p className="mt-1 font-mono text-[7px] normal-case leading-relaxed tracking-[0.03em] text-white/38">
          {COUNTRY_CHOROPLETH_COLOR_BINDING} Country-only publisher precision contributes to inspection uncertainty but never the color count. Coarse, offshore/airspace, unlocated, overlapping-boundary-ambiguous, and unmatched records are explicit exclusions. {NATURAL_EARTH_NEUTRALITY_NOTICE}
        </p>
        <p className="mt-1 font-mono text-[8px] uppercase leading-relaxed tracking-[0.06em] text-cyan-100/48">
          {countryAccount ? `admin-0 source features ${countryAccount.rendered}/${countryAccount.total} rendered · zero baseline explicit · no adaptive data omission` : "admin-0 source-feature ledger initializes with the globe"}
        </p>
      </section>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Deterministic incident aggregation">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Spatial incident clusters — exact counts</p>
        <div className="mt-1.5 space-y-1 font-mono text-[8px] uppercase leading-snug tracking-[0.055em] text-white/50">
          <LegendRow text={`H3 membership is camera-independent and filter-before-aggregation; raw points at ${INCIDENT_CLUSTER_RAW_EVENT_THRESHOLD} or fewer incidents. ${INCIDENT_CLUSTER_BAND_LABEL}. Membership never changes on pan at fixed zoom.`}>
            <span aria-hidden="true" className="inline-flex h-4 min-w-5 items-center justify-center rounded-full border border-amber-200/50 px-1 text-[8px] text-amber-100">42</span>
          </LegendRow>
          <LegendRow text={`numeric badge = exact aggregated non-critical filtered incidents, never estimate/sample; cluster color = maximum member severity only; cluster radius ${INCIDENT_CLUSTER_RADIUS_BINDING.formula}; centroid is weighted spherical aggregation anchor, never incident origin/footprint`}>
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-full border border-[#E69F00] bg-[#E69F00]/20" />
          </LegendRow>
          <LegendRow text="click r1-r4 zooms exactly one H3 resolution finer; click r5 opens the complete uncapped member inspection. Critical incidents are exempt from absorption and remain individually inspectable at every zoom">
            <span aria-hidden="true" className="font-mono text-[11px] leading-none text-amber-100">⌕</span>
          </LegendRow>
        </div>
        <p className="mt-1 font-mono text-[8px] uppercase leading-relaxed tracking-[0.055em] text-cyan-100/48">
          {incidentAccount
            ? incidentAccount.aggregationMode === "h3-hierarchical"
              ? `incident source ledger ${incidentAccount.rendered}/${incidentAccount.total} represented · ${incidentAccount.omitted} culled · glyphs ${incidentAccount.glyphRendered}/${incidentAccount.glyphTotal} · clustered incidents ${incidentAccount.clusteredEventsRendered}/${incidentAccount.clusteredEventsTotal} · H3 r${incidentAccount.aggregationResolution}`
              : `incident raw ledger ${incidentAccount.rendered}/${incidentAccount.total} rendered · ${incidentAccount.omitted} culled · raw threshold ${incidentAccount.rawPointThreshold}`
            : "incident aggregation ledger initializes with the globe; aggregation and adaptive culling are separately counted"}
        </p>
      </section>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Spatial precision symbols">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Incident spatial precision</p>
        <div className="mt-1.5 space-y-1 font-mono text-[8px] uppercase leading-snug tracking-[0.055em] text-white/50">
          {precisionEntries.map((entry) => (
            <LegendRow key={entry.precisionClass} text={`${entry.label}${entry.measuredRadiusKm !== null ? ` — measured ${entry.measuredRadiusKm} km` : entry.displayRadiusKm !== null ? ` — symbolic ${entry.displayRadiusKm} km cue` : ""}`}>
              {precisionGlyph(entry.geometryTreatment)}
            </LegendRow>
          ))}
        </div>
        <p className="mt-1.5 font-mono text-[8px] normal-case leading-relaxed tracking-[0.035em] text-amber-100/44">
          Only the UCDP 25 km ring is a source-stated radius. Fixed symbolic cues are scale-class warnings, not administrative boundaries, uncertainty measurements, damage areas, or footprints. Reticles mark broad reference coordinates.
        </p>
        <p className="mt-1 font-mono text-[8px] uppercase leading-relaxed tracking-[0.06em] text-cyan-100/48">
          {uncertaintyAccount
            ? `uncertainty geometry ${uncertaintyAccount.rendered}/${uncertaintyAccount.total} rendered · ${uncertaintyAccount.omitted} adaptively culled; central incident points remain clickable`
            : "uncertainty geometry ledger initializes with the globe; central incident points remain clickable if geometry is culled"}
        </p>
      </section>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Non incident reference layers">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Reference / measurement layers — not incidents</p>
        <div className="mt-1.5 space-y-1.5 font-mono text-[8px] uppercase leading-snug tracking-[0.055em] text-white/50">
          <LegendRow text={`${NON_INCIDENT_SPATIAL_SEMANTICS.gpsInterference.entityLabel}: native H3 boundary; color = affected share yellow 0–4%, orange >4–10%, red-purple >10–100%; no size channel`}>
            <Signal className="h-3 w-3 text-[#CC79A7]" />
          </LegendRow>
          <LegendRow text="IODA diamond reticle #75bdd1 country / #548498 region = connectivity reference, never outage origin or footprint; reticle radius 0.72° country / 0.46° region; center radius 0.066/0.047 by scope only">
            <span aria-hidden="true" className="inline-block h-3 w-3 rotate-45 border border-[#75bdd1]" />
          </LegendRow>
          <LegendRow text="GDELT media mention: #9fb0c9 city/landmark gazetteer, #6d7a91 state/admin-1 centroid; every mention also carries a slate reference ring (small dotted city/landmark, larger dashed centroid); radius = article count only, min 0.032 cap 0.074">
            <Newspaper className="h-3 w-3 text-[#9fb0c9]" />
          </LegendRow>
          <LegendRow text="ReliefWeb national-centroid metadata: record-kind color only — disaster #ff9a62, situation report #7dd8d0, appeal #f0c36d, map/infographic #93b8e8, other report #a8a3d8; radius = record count only, min 0.038 cap 0.082; never report location, disaster footprint, or incident">
            <HandHeart className="h-3 w-3 text-[#7dd8d0]" />
          </LegendRow>
          <LegendRow text="Environmental point: category color only (cyclone #5A9BD4, flood #4DB6AC, drought #D8B84E, wildfire #C9555C, volcano/red-alert #9B72B0/#C65D9E, earthquake/orange-alert #9C7A4A/#D99041, other #5DAB72), fixed radius 0.062; magnitude never changes size; green dotted ring = instrumented point reference, amber dashed caution ring = pixel/event/area reference or unknown precision">
            <Leaf className="h-3 w-3 text-[#009E73]" />
          </LegendRow>
        </div>
      </section>

      <section className="mt-2 border-t border-white/8 pt-2" aria-label="Transport orbital and temporal channels">
        <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-amber-100/48">Transport, orbital, freshness</p>
        <div className="mt-1.5 space-y-1 font-mono text-[8px] uppercase leading-snug tracking-[0.055em] text-white/50">
          <LegendRow text="military aircraft color = aircraft role; fixed particle radius-equivalent 0.052; tracks are dead-reckoning only while evidence is fresh/aging">
            <Plane className="h-3 w-3 text-[#b8c29a]" />
          </LegendRow>
          <LegendRow text="civil aviation green/cargo orange = operator class; fixed radius-equivalent 0.035">
            <Radar className="h-3 w-3 text-[#9fb7a8]" />
          </LegendRow>
          <LegendRow text="AIS vessel color = vessel class; fixed radius-equivalent 0.038">
            <Ship className="h-3 w-3 text-[#7da6a1]" />
          </LegendRow>
          <LegendRow text="satellite pale gold = propagated TLE ephemeris context, fixed radius-equivalent 0.046, never measured position">
            <Satellite className="h-3 w-3 text-[#d8c77f]" />
          </LegendRow>
          <LegendRow text="launch violet fixed radius 0.074; color freshness reflects schedule state only">
            <Rocket className="h-3 w-3 text-[#bf5af2]" />
          </LegendRow>
          <LegendRow text="dashed amber-to-severity signal arc = temporal incident sequence only; endpoints restricted to point/local/district-or-better incident classes; never movement, causality, a route, or a verified connection">
            <LineGlyph color="#d6a84f" style="dashed" />
          </LegendRow>
          <LegendRow text="animated attention ring = incident salience only (max radius 1.55 + intensity × 3.15°, selected 7.2°); never uncertainty, damage radius, footprint, or a direct casualty measurement">
            <span aria-hidden="true" className="inline-block h-3.5 w-3.5 rounded-full border border-[#F0E442]/70" />
          </LegendRow>
        </div>
        <div className="mt-2 border-t border-white/8 pt-2 font-mono text-[8px] uppercase leading-relaxed tracking-[0.07em] text-white/38">
          <p>Alpha/evidence currency for non-incident time-aware layers: fresh ×1.00 · aging ×0.84 · stale ×0.58 · invalid ×0.72 · future ×0.82 · missing/unknown ×0.88 · expired transport withheld. Preservation multipliers: preserved ×0.78 · stale-retained ×0.72 · fallback/degraded ×0.86. Alpha never encodes severity, tone, magnitude, or spatial precision.</p>
          <p className="mt-1">Conflict incidents are fixed event records: their cores do not fade as freshness, and unresolved time windows are disclosed textually rather than reused as spatial precision.</p>
          {freshnessSummary ? <p className="mt-1 text-amber-100/48">{freshnessSummary}</p> : null}
          {layerFreshness?.internetOutages.availability === "preserved" ? <p className="mt-1 text-cyan-100/46">outage rows are preserved detections, not verified current outages</p> : null}
        </div>
      </section>
    </>
  );

  return (
    <>
      <details className="godseye-panel pointer-events-auto absolute bottom-[104px] left-3 z-30 w-[min(19.5rem,calc(100vw-1.5rem))] overflow-hidden xl:hidden" aria-label="Binding map legend">
        <summary className="cursor-pointer px-3 py-2 font-mono text-[9px] uppercase tracking-[0.2em] text-amber-100/56">Binding legend</summary>
        <div className="max-h-[62vh] overflow-y-auto border-t border-white/8 px-3 py-2.5">{legendBody}</div>
      </details>
      <aside className="godseye-panel pointer-events-auto absolute bottom-[104px] left-4 z-30 hidden max-h-[calc(100vh-176px)] w-[19.5rem] overflow-y-auto px-3 py-2.5 xl:block" aria-label="Binding map legend">
        {legendBody}
      </aside>
    </>
  );
}
