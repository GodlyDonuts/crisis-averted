import type {
  ConflictEvent,
  ConflictSourceFamily,
  EvidenceAssessmentFactor,
  EvidenceAssessmentFactorKey,
  EvidenceAssessmentPenalty,
  SourceGovernanceLedger,
  SourceLedgerEntry,
  UnifiedEvidenceAssessment,
  UnifiedVerificationState,
} from "@/types/conflict";
import { resolveIncidentOccurrenceWindow } from "@/lib/incidentTime";
import { classifyIncidentSpatialPrecision } from "@/lib/spatialPrecision";

/**
 * Unified evidence/confidence taxonomy and deterministic assessment engine
 * (catalog batch 24, unified-evidence-confidence/v1).
 *
 * The state is rule-gated; the numeric support score is secondary. Neither is a probability,
 * an AI judgment, or operational authority. Missing evidence contributes zero and is never
 * renormalized upward. Contextual observations are explicit exclusions: media attention,
 * humanitarian metadata, transport positions, outage detections, and environmental data do
 * not become independent incident corroboration merely because they are nearby in space/time.
 */

export const UNIFIED_EVIDENCE_TAXONOMY_VERSION = "unified-evidence-confidence/v1";
export const UNIFIED_INCIDENT_CONTEXT_EXCLUSION =
  "Transport positions, media mentions, humanitarian metadata, outage detections, and environmental observations are never counted as independent incident corroboration; convergence context cannot raise an incident verification state by itself.";

export const UNIFIED_VERIFICATION_STATES: UnifiedVerificationState[] = [
  "unconfirmed",
  "single-source",
  "corroborated",
  "confirmed-authoritative",
  "contested",
  "corrected",
  "retracted",
  "inferred",
  "contextual",
  "not-applicable",
  "unknown",
];

export const VERIFICATION_STATE_META: Record<UnifiedVerificationState, {
  label: string;
  shortLabel: string;
  color: string;
  softColor: string;
  description: string;
}> = {
  unconfirmed: {
    label: "Unconfirmed report",
    shortLabel: "UNCONFIRMED",
    color: "#9aa4b2",
    softColor: "rgba(154,164,178,0.08)",
    description: "An incident claim exists but traceable provenance is absent or too thin; this is not a denial.",
  },
  "single-source": {
    label: "Single-source report",
    shortLabel: "SINGLE SOURCE",
    color: "#d7dce4",
    softColor: "rgba(215,220,228,0.07)",
    description: "Traceable incident evidence rests on one source family/report chain; no independent corroboration is implied.",
  },
  corroborated: {
    label: "Independently corroborated",
    shortLabel: "CORROBORATED",
    color: "#30d158",
    softColor: "rgba(48,209,88,0.09)",
    description: "At least two independent source families report materially consistent incident evidence; this is not certification of truth.",
  },
  "confirmed-authoritative": {
    label: "Authoritative-coded record",
    shortLabel: "AUTHORITATIVE",
    color: "#64d2ff",
    softColor: "rgba(100,210,255,0.09)",
    description: "A final authoritative methodology explicitly marks the record clear/verified under its own rules; authoritative coding is not absolute proof.",
  },
  contested: {
    label: "Contested evidence",
    shortLabel: "CONTESTED",
    color: "#ff8a00",
    softColor: "rgba(255,138,0,0.10)",
    description: "Retained evidence materially disagrees; contradictions are preserved rather than averaged away.",
  },
  corrected: {
    label: "Publisher-corrected",
    shortLabel: "CORRECTED",
    color: "#ffd60a",
    softColor: "rgba(255,214,10,0.09)",
    description: "The publisher explicitly corrected this record. Correction is never inferred from disagreement alone.",
  },
  retracted: {
    label: "Publisher-retracted",
    shortLabel: "RETRACTED",
    color: "#ff453a",
    softColor: "rgba(255,69,58,0.10)",
    description: "The publisher explicitly retracted this record. Retraction is terminal evidence lifecycle metadata.",
  },
  inferred: {
    label: "Inferred linkage",
    shortLabel: "INFERRED",
    color: "#bf5af2",
    softColor: "rgba(191,90,242,0.09)",
    description: "Records were algorithmically grouped within one family; linkage is inference, not independent corroboration.",
  },
  contextual: {
    label: "Contextual observation",
    shortLabel: "CONTEXT",
    color: "#7dd8d0",
    softColor: "rgba(125,216,208,0.08)",
    description: "A non-incident measurement/mention/context object. It may describe its own domain but never verifies a conflict incident.",
  },
  "not-applicable": {
    label: "Verification not applicable",
    shortLabel: "N/A",
    color: "#8e8e93",
    softColor: "rgba(142,142,147,0.08)",
    description: "Verification is not meaningful for a reference, schedule, or non-event object.",
  },
  unknown: {
    label: "Verification unknown",
    shortLabel: "UNKNOWN",
    color: "#6e6e73",
    softColor: "rgba(110,110,115,0.10)",
    description: "Essential metadata is missing, malformed, or unclassifiable; unknown is explicit rather than silently fresh or confirmed.",
  },
};

const INCIDENT_STATES: UnifiedVerificationState[] = [
  "unconfirmed",
  "single-source",
  "corroborated",
  "confirmed-authoritative",
  "contested",
  "corrected",
  "retracted",
  "inferred",
];

function factor(
  key: EvidenceAssessmentFactorKey,
  label: string,
  maxScore: number,
  score: number,
  evidencePresent: boolean,
  rationale: string,
): EvidenceAssessmentFactor {
  return {
    key,
    label,
    maxScore,
    score: Math.max(0, Math.min(maxScore, Math.round(score * 100) / 100)),
    evidencePresent,
    rationale,
  };
}

function clampSupport(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function supportBand(score: number): UnifiedEvidenceAssessment["supportBand"] {
  if (score >= 80) return "very-high";
  if (score >= 65) return "high";
  if (score >= 45) return "moderate";
  if (score >= 25) return "low";
  return "very-low";
}

function familyOf(event: ConflictEvent): ConflictSourceFamily {
  return event.sourceFamily ?? "unknown";
}

const REGISTRY_SOURCE_BY_FAMILY: Partial<Record<ConflictSourceFamily, string>> = {
  warheatmap: "warheatmap-events",
  mapofwars: "map-of-wars",
  ucdp: "ucdp-ged-candidate",
  acled: "acled-political-violence",
};

/** Find the deterministic ledger entry for a publisher family when governance provenance is loaded. */
export function registryEntryForSourceFamily(
  ledger: SourceGovernanceLedger | null | undefined,
  family: ConflictSourceFamily,
): SourceLedgerEntry | null {
  const expectedId = REGISTRY_SOURCE_BY_FAMILY[family];
  if (!ledger || !expectedId) return null;
  const sourceGroups = [
    ...Object.keys(ledger.collections ?? {}).sort().map((key) => ledger.collections[key]?.sources ?? []),
    ...Object.keys(ledger.artifacts ?? {}).sort().map((key) => ledger.artifacts?.[key]?.sources ?? []),
  ];
  for (const sources of sourceGroups) {
    const matches = sources
      .filter((source) => source.sourceId === expectedId)
      .sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.displayName.localeCompare(b.displayName));
    if (matches[0]) return matches[0];
  }
  return null;
}

function normalizedFamilyKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ") || "unknown";
}

function isUcdpFinalClear(event: ConflictEvent): boolean {
  if (!event.ucdp) return false;
  const release = (event.ucdp.dataset_release ?? "").toLowerCase();
  const status = (event.ucdp.code_status ?? "").toLowerCase();
  return !release.includes("candidate") && status.includes("clear");
}

function authoritativeBasis(event: ConflictEvent): string | null {
  if (!isUcdpFinalClear(event)) return null;
  return `UCDP final GED release ${event.ucdp?.dataset_version ?? "unknown"} carries code_status '${event.ucdp?.code_status ?? "unknown"}' under the publisher's coding methodology`;
}

function traceableProvenance(event: ConflictEvent): boolean {
  return Boolean(
    event.sourceName
    || event.sourceUrl
    || event.sources.length > 0
    || event.ucdp
    || event.acled,
  );
}

function ucdpFatalityIntervalInconsistent(event: ConflictEvent): boolean {
  const ucdp = event.ucdp;
  return Boolean(
    ucdp
    && typeof ucdp.low === "number"
    && typeof ucdp.best === "number"
    && typeof ucdp.high === "number"
    && (ucdp.low > ucdp.best || ucdp.best > ucdp.high),
  );
}

function independenceFactor(event: ConflictEvent): EvidenceAssessmentFactor {
  const family = familyOf(event);
  const independentFamilies = Math.max(1, event.incident?.independentFamilyCount ?? 1);
  const confidence = event.incident?.confidence ?? "single-source";
  if (confidence === "corroborated" && independentFamilies >= 2) {
    const score = Math.min(25, 15 + 5 * (independentFamilies - 2));
    return factor("independence", "Source independence", 25, score, true,
      `${independentFamilies} independent source families contribute evidence; family diversity, not raw link count, drives this factor`);
  }
  if (confidence === "inferred") {
    return factor("independence", "Source independence", 25, family === "unknown" ? 0 : 4, family !== "unknown",
      `all linked reports resolve to one source family (${family}); algorithmic duplicate linkage is not independent corroboration`);
  }
  if (family === "unknown") {
    return factor("independence", "Source independence", 25, 0, false,
      "source family is unknown, so independence cannot be established and contributes zero rather than being guessed");
  }
  return factor("independence", "Source independence", 25, 8, true,
    `one traceable source family (${family}) supports the incident; one family cannot independently corroborate itself`);
}

function corroborationFactor(event: ConflictEvent): EvidenceAssessmentFactor {
  const independentFamilies = Math.max(1, event.incident?.independentFamilyCount ?? 1);
  const confidence = event.incident?.confidence ?? "single-source";
  const contradictionCount = event.evidence?.contradictions.length ?? 0;
  if (contradictionCount > 0 || confidence === "contested") {
    return factor("corroboration", "Independent corroboration", 20, 0, true,
      `${contradictionCount || 1} material contradiction${(contradictionCount || 1) === 1 ? "" : "s"} prevent consistent corroboration even where multiple reports exist`);
  }
  if (confidence === "corroborated" && independentFamilies >= 2) {
    const score = Math.min(20, 12 + 4 * (independentFamilies - 1));
    const reports = Math.max(1, event.incident?.memberCount ?? 1);
    return factor("corroboration", "Independent corroboration", 20, score, true,
      `${reports} retained report${reports === 1 ? "" : "s"} across ${independentFamilies} independent families are materially consistent under deterministic correlation rules`);
  }
  if (confidence === "inferred") {
    return factor("corroboration", "Independent corroboration", 20, 0, true,
      "same-family linked reports remain evidence but are not independent corroboration");
  }
  return factor("corroboration", "Independent corroboration", 20, 0, true,
    "no independent second source family corroborates the incident; this is a coverage statement, not a dismissal");
}

function authorityFactor(event: ConflictEvent, registry: SourceLedgerEntry | null = null): EvidenceAssessmentFactor {
  const family = familyOf(event);
  const registrySuffix = registry ? ` Source registry '${registry.sourceId}' classifies authority as ${registry.confidence.authority}: ${registry.confidence.verification}` : "";
  if (family === "ucdp") {
    const finalClear = isUcdpFinalClear(event);
    const candidate = (event.ucdp?.dataset_release ?? "").toLowerCase().includes("candidate");
    const rationale = finalClear
      ? "UCDP final GED is an authoritative academic coding source and the row is marked clear under its methodology"
      : candidate
        ? "UCDP Candidate rows are authoritative-source preliminary coding and may be revised before final release"
        : "UCDP methodology is authoritative for coded organized-violence records, but this row lacks final clear status";
    return factor("source-authority", "Source authority", 15, finalClear ? 15 : candidate ? 11 : 12, true, rationale + registrySuffix);
  }
  if (family === "acled") {
    return factor("source-authority", "Source authority", 15, 12, true,
      `ACLED is an independent research-coded event dataset with published methodology; its coding is evidence, not incident certification.${registrySuffix}`);
  }
  if (family === "warheatmap") {
    return factor("source-authority", "Source authority", 15, 8, true,
      `WarHeatMap is an OSINT aggregation layer; publisher verification flags and citations are provenance evidence, not independent authority.${registrySuffix}`);
  }
  if (family === "mapofwars") {
    return factor("source-authority", "Source authority", 15, 7, true,
      `Map of Wars rows are structured source-derived records; authority depends on the retained upstream metadata.${registrySuffix}`);
  }
  return factor("source-authority", "Source authority", 15, 0, false,
    "source authority cannot be evaluated because the publisher family is unknown; unknown authority contributes zero rather than a guessed baseline");
}

function freshnessFactor(event: ConflictEvent, nowMs: number | undefined): EvidenceAssessmentFactor {
  if (!Number.isFinite(nowMs) || !Number.isFinite(event.updatedAt)) {
    return factor("freshness", "Evidence freshness", 10, 0, false,
      "no trustworthy update/evaluation clock pair is available; freshness contributes zero rather than being guessed");
  }
  const delta = (nowMs as number) - event.updatedAt;
  if (delta < -15 * 60 * 1000) {
    return factor("freshness", "Evidence freshness", 10, 0, false,
      "update timestamp is materially in the future; freshness is invalid rather than negative-age fresh");
  }
  const hours = Math.max(0, delta / 36e5);
  const score = hours <= 6 ? 10 : hours <= 24 ? 8 : hours <= 72 ? 6 : hours <= 24 * 7 ? 4 : hours <= 24 * 30 ? 2 : 1;
  return factor("freshness", "Evidence freshness", 10, score, true,
    `record update is ${Math.round(hours * 10) / 10}h older than the evaluation horizon; freshness measures evidence currency only, not incident truth`);
}

function spatialFactor(event: ConflictEvent): EvidenceAssessmentFactor {
  const spatial = classifyIncidentSpatialPrecision(event);
  const scoreByClass: Record<string, number> = {
    point: 10,
    "local-25km": 9,
    "locality-centroid": 8,
    district: 6,
    province: 3,
    "linear-fuzzy": 2,
    country: 1,
    "offshore-airspace": 1,
    coarse: 1,
    unknown: 0,
  };
  return factor("spatial-precision", "Spatial precision", 10, scoreByClass[spatial.precisionClass] ?? 0, spatial.precisionClass !== "unknown",
    `${spatial.label}: ${spatial.coordinateMeaning} Coarse/reference coordinates weaken spatial support and are never upgraded to exact origins`);
}

function temporalFactor(event: ConflictEvent): EvidenceAssessmentFactor {
  const occurrence = resolveIncidentOccurrenceWindow(event);
  if (!occurrence) {
    return factor("temporal-precision", "Temporal precision", 8, 0, false,
      "occurrence metadata cannot be resolved; temporal evidence contributes zero rather than being inferred upward");
  }
  if (occurrence.precision === "second") {
    return factor("temporal-precision", "Temporal precision", 8, 8, true,
      `publisher-second occurrence time (${occurrence.label}) supports exact temporal alignment`);
  }
  if (occurrence.precision === "day") {
    return factor("temporal-precision", "Temporal precision", 8, 5, true,
      `day-precision occurrence window (${occurrence.label}) supports same-day alignment only`);
  }
  return factor("temporal-precision", "Temporal precision", 8, 2, true,
    `range-precision occurrence window (${occurrence.label}) supports bounded interval membership only`);
}

function methodologyFactor(event: ConflictEvent): EvidenceAssessmentFactor {
  const family = familyOf(event);
  const citationCount = event.sources.length + (event.sourceUrl ? 1 : 0);
  if (family === "ucdp") {
    const finalClear = isUcdpFinalClear(event);
    const candidate = (event.ucdp?.dataset_release ?? "").toLowerCase().includes("candidate");
    const sourceCount = event.ucdp?.number_of_sources ?? 0;
    return factor("methodology", "Publisher methodology", 12, finalClear ? 12 : candidate ? 8 : 10, true,
      `${finalClear ? "final clear" : candidate ? "preliminary candidate" : "coded"} UCDP methodology; ${sourceCount || "no"} publisher source count supplied; structured low/best/high fatality fields are retained`);
  }
  if (family === "acled") {
    return factor("methodology", "Publisher methodology", 12, 10, true,
      "ACLED research-coded methodology with source scale, actor, precision, and notes fields retained");
  }
  if (family === "warheatmap") {
    const score = Math.min(8, 3 + Math.min(3, citationCount));
    return factor("methodology", "Publisher methodology", 12, score, citationCount > 0 || Boolean(event.sourceName),
      `OSINT aggregation metadata: ${citationCount} citation link${citationCount === 1 ? "" : "s"}; publisher verified flag ${event.verified ? "present" : "absent"} is source-reported provenance only and contributes no independent-confirmation points`);
  }
  if (family === "mapofwars") {
    return factor("methodology", "Publisher methodology", 12, 6, true,
      "structured Map of Wars normalization preserves upstream row metadata; methodology detail is thinner than curated event datasets");
  }
  return factor("methodology", "Publisher methodology", 12, traceableProvenance(event) ? 2 : 0, traceableProvenance(event),
    traceableProvenance(event)
      ? "some provenance exists but the publisher methodology cannot be identified"
      : "no source name, citation, or structured publisher metadata is available");
}

function stateDetermination(event: ConflictEvent): { state: UnifiedVerificationState; reason: string } {
  if (!event.title || !Number.isFinite(event.occurredAt)) {
    return {
      state: "unknown",
      reason: "essential incident title or occurrence metadata is missing/malformed, so the record cannot be classified into an incident verification state",
    };
  }
  const lifecycle = event.verificationLifecycle;
  if (lifecycle?.status === "retracted" && lifecycle.note.trim()) {
    return {
      state: "retracted",
      reason: `publisher explicitly retracted this record: ${lifecycle.note}`,
    };
  }
  if (lifecycle?.status === "corrected" && lifecycle.note.trim()) {
    return {
      state: "corrected",
      reason: `publisher explicitly corrected this record: ${lifecycle.note}`,
    };
  }
  const contradictionCount = event.evidence?.contradictions.length ?? 0;
  if (event.incident?.confidence === "contested" || contradictionCount > 0) {
    return {
      state: "contested",
      reason: `${contradictionCount || 1} material contradiction${(contradictionCount || 1) === 1 ? "" : "s"} are preserved in the evidence cluster; disagreement takes precedence over corroboration`,
    };
  }
  const basis = authoritativeBasis(event);
  if (basis) {
    return {
      state: "confirmed-authoritative",
      reason: `${basis}; this is authoritative coding under publisher methodology, not absolute proof or operational confirmation`,
    };
  }
  if (event.incident?.confidence === "corroborated" && (event.incident.independentFamilyCount ?? 1) >= 2) {
    return {
      state: "corroborated",
      reason: `${event.incident.independentFamilyCount} independent source families report materially consistent evidence under deterministic incident correlation`,
    };
  }
  if (event.incident?.confidence === "inferred") {
    return {
      state: "inferred",
      reason: "multiple reports were algorithmically grouped but all resolve to one source family, so linkage is inferred duplicate reporting rather than independent corroboration",
    };
  }
  if (traceableProvenance(event)) {
    return {
      state: "single-source",
      reason: `traceable evidence rests on one source family (${familyOf(event)}); absence of independent corroboration is a coverage statement, not dismissal`,
    };
  }
  return {
    state: "unconfirmed",
    reason: "the incident claim lacks a source name, citation link, or structured publisher provenance; it remains visible but unconfirmed",
  };
}

export interface IncidentEvidenceAssessmentOptions {
  /** Evaluation horizon, normally the feed fetch time. Never read from the wall clock here. */
  nowMs?: number;
  /** Loaded machine-readable source governance ledger. Used as provenance/methodology evidence only, never as proof of incident truth. */
  sourceGovernanceLedger?: SourceGovernanceLedger | null;
}

/** Deterministically assess one canonical conflict incident or singleton incident report. */
export function assessIncidentEvidence(
  event: ConflictEvent,
  options: IncidentEvidenceAssessmentOptions = {},
): UnifiedEvidenceAssessment {
  const family = familyOf(event);
  const registry = registryEntryForSourceFamily(options.sourceGovernanceLedger, family);
  const stateInfo = stateDetermination(event);
  const meta = VERIFICATION_STATE_META[stateInfo.state];
  const factors = [
    independenceFactor(event),
    corroborationFactor(event),
    authorityFactor(event, registry),
    freshnessFactor(event, options.nowMs),
    spatialFactor(event),
    temporalFactor(event),
    methodologyFactor(event),
  ];
  const penalties: EvidenceAssessmentPenalty[] = [];
  const contradictionCount = event.evidence?.contradictions.length ?? 0;
  if (contradictionCount > 0) {
    penalties.push({
      key: "contradiction",
      points: Math.min(24, contradictionCount * 12),
      rationale: `${contradictionCount} contradiction${contradictionCount === 1 ? "" : "s"} materially reduce evidence support but never erase or average the conflicting reports`,
    });
  }
  if (ucdpFatalityIntervalInconsistent(event)) {
    penalties.push({
      key: "internal-inconsistency",
      points: 8,
      rationale: "UCDP low/best/high fatality interval is internally inconsistent; published values are preserved rather than silently repaired",
    });
  }
  const missingProvenance = !traceableProvenance(event);
  if (missingProvenance) {
    penalties.push({
      key: "missing-provenance",
      points: 12,
      rationale: "no source name, citation URL, UCDP metadata, or ACLED metadata is available; missing provenance is an explicit evidence gap",
    });
  }
  if (Number.isFinite(options.nowMs) && Number.isFinite(event.updatedAt) && event.updatedAt - (options.nowMs as number) > 15 * 60 * 1000) {
    penalties.push({
      key: "invalid-temporal-metadata",
      points: 4,
      rationale: "update timestamp is materially in the future relative to the evaluation horizon; temporal metadata cannot be treated as current evidence",
    });
  }

  const positive = factors.reduce((sum, item) => sum + item.score, 0);
  const penalty = penalties.reduce((sum, item) => sum + item.points, 0);
  const supportScore = clampSupport(positive - penalty);
  const reasons = [
    stateInfo.reason,
    ...factors.map((item) => `${item.label}: ${item.rationale} [${item.score}/${item.maxScore}]`),
    ...penalties.map((item) => `penalty ${item.key}: ${item.rationale} [-${item.points}]`),
    `evidence-support total ${supportScore}/100 is arithmetic over bounded factors minus explicit penalties; it is not a probability, verification percentage, or operational confidence`,
  ];
  return {
    schemaVersion: UNIFIED_EVIDENCE_TAXONOMY_VERSION,
    taxonomyVersion: UNIFIED_EVIDENCE_TAXONOMY_VERSION,
    state: stateInfo.state,
    stateLabel: meta.label,
    shortLabel: meta.shortLabel,
    supportScore,
    supportBand: supportBand(supportScore),
    factors,
    penalties,
    reasons,
    limitations: [
      "Verification state describes evidence structure and publisher methodology only; it does not certify that the incident occurred exactly as reported.",
      "A publisher verified flag is retained as provenance metadata but never by itself creates independent corroboration or authoritative confirmation.",
      "Absence of corroboration is a coverage statement, not evidence that the incident did not occur.",
      UNIFIED_INCIDENT_CONTEXT_EXCLUSION,
    ],
    contextualExclusions: [
      "GDELT/media attention derives from the same event ecosystem as incident reporting and is never independent corroboration.",
      "ReliefWeb humanitarian metadata is contextual indexing, not incident evidence.",
      "Aviation, maritime, satellite, outage, environmental, launch, and GNSS observations may support co-occurrence analysis but do not verify conflict incidents by proximity alone.",
    ],
    provenance: {
      sourceFamily: family,
      sourceName: event.sourceName ?? (family === "ucdp" ? "UCDP" : family === "acled" ? "ACLED" : null),
      citationCount: event.sources.length + (event.sourceUrl ? 1 : 0),
      publisherVerifiedFlag: event.verified === true,
      authoritativeBasis: authoritativeBasis(event),
      lifecycleStatus: event.verificationLifecycle?.status ?? "none",
      updatedAt: Number.isFinite(event.updatedAt) ? event.updatedAt : null,
      registry: registry ? {
        sourceId: registry.sourceId,
        authority: registry.confidence.authority,
        verification: registry.confidence.verification,
        coverage: registry.confidence.coverage,
        automation: registry.confidence.automation,
        licenseStatus: registry.license.status,
        redistributionRisk: registry.redistribution.publicStaticRisk,
        attribution: registry.attribution.text,
      } : null,
    },
  };
}

/** Return the attached deterministic assessment, computing a clock-independent fallback for legacy/test records. */
export function getIncidentEvidenceAssessment(event: ConflictEvent): UnifiedEvidenceAssessment {
  return event.evidenceAssessment ?? assessIncidentEvidence(event);
}

export interface UnifiedAssessmentSummary {
  taxonomyVersion: string;
  assessedIncidentCount: number;
  missingAssessmentCount: number;
  stateCounts: Record<UnifiedVerificationState, number>;
}

export function emptyUnifiedAssessmentSummary(): UnifiedAssessmentSummary {
  const stateCounts = {} as Record<UnifiedVerificationState, number>;
  for (const state of UNIFIED_VERIFICATION_STATES) stateCounts[state] = 0;
  return {
    taxonomyVersion: UNIFIED_EVIDENCE_TAXONOMY_VERSION,
    assessedIncidentCount: 0,
    missingAssessmentCount: 0,
    stateCounts,
  };
}

/** Attach immutable additive assessments to canonical incidents and compute exact state counts. */
export function withUnifiedEvidenceAssessments(
  events: readonly ConflictEvent[],
  options: IncidentEvidenceAssessmentOptions = {},
): { events: ConflictEvent[]; summary: UnifiedAssessmentSummary } {
  const summary = emptyUnifiedAssessmentSummary();
  const assessed = events.map((event) => {
    const assessment = assessIncidentEvidence(event, options);
    summary.assessedIncidentCount += 1;
    summary.stateCounts[assessment.state] += 1;
    // Embedded evidence members are full source reports in their own right. Assess one
    // deterministic nesting level as well so export drill-down never falls back to a weaker
    // clock-less assessment for a member whose provenance/precision is already known.
    const evidence = event.evidence
      ? {
        ...event.evidence,
        members: event.evidence.members.map((member) => ({
          ...member,
          event: {
            ...member.event,
            evidenceAssessment: assessIncidentEvidence(member.event, options),
          },
        })),
      }
      : event.evidence;
    return { ...event, evidence, evidenceAssessment: assessment };
  });
  return { events: assessed, summary };
}

/** Summarize events that may already carry assessments without recomputing or mutating them. */
export function summarizeUnifiedEvidenceAssessments(events: readonly ConflictEvent[]): UnifiedAssessmentSummary {
  const summary = emptyUnifiedAssessmentSummary();
  for (const event of events) {
    if (!event.evidenceAssessment) {
      summary.missingAssessmentCount += 1;
      continue;
    }
    summary.assessedIncidentCount += 1;
    summary.stateCounts[event.evidenceAssessment.state] += 1;
  }
  return summary;
}

/* ------------------------------------------------------------------------- */
/* Revision-state transition validation                                       */
/* ------------------------------------------------------------------------- */

export interface VerificationTransitionEvidence {
  source: string;
  authority?: "authoritative" | "independent" | "contextual" | "unknown";
  independence?: "independent" | "same-family" | "derivative" | "unknown";
  lifecycle?: "correction" | "retraction" | "none";
  url?: string | null;
  note?: string | null;
}

export interface VerificationTransition {
  from: UnifiedVerificationState;
  to: UnifiedVerificationState;
  /** Required human-readable evidence rationale. A bare state flip is invalid. */
  reason: string;
  evidence: VerificationTransitionEvidence[];
}

export function isUnifiedVerificationState(value: unknown): value is UnifiedVerificationState {
  return typeof value === "string" && UNIFIED_VERIFICATION_STATES.includes(value as UnifiedVerificationState);
}

/**
 * Validate a proposed taxonomy transition. This is intentionally conservative and is used
 * for tests/tools rather than mutating incidents: assessments are recomputed from evidence,
 * and corrections/retractions require explicit publisher lifecycle evidence.
 */
export function validateVerificationTransition(transition: VerificationTransition): { valid: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!isUnifiedVerificationState(transition.from)) reasons.push(`invalid source state '${String(transition.from)}'`);
  if (!isUnifiedVerificationState(transition.to)) reasons.push(`invalid target state '${String(transition.to)}'`);
  if (reasons.length > 0) return { valid: false, reasons };
  if (transition.from === transition.to) reasons.push("a transition must change state; unchanged reassessment is not a lifecycle transition");
  if (!transition.reason.trim()) reasons.push("transition reason is required");
  if (transition.from === "retracted") reasons.push("retracted is terminal for the same evidence object; publish a new corrected object rather than unretracting it");

  const incidentTarget = INCIDENT_STATES.includes(transition.to);
  if ((transition.from === "contextual" || transition.from === "not-applicable") && incidentTarget) {
    reasons.push("a contextual/non-event object cannot be promoted into incident verification; a distinct incident evidence object with its own provenance is required");
  }
  if (transition.to === "corrected" && !transition.evidence.some((item) => item.lifecycle === "correction")) {
    reasons.push("corrected requires explicit publisher correction evidence");
  }
  if (transition.to === "retracted" && !transition.evidence.some((item) => item.lifecycle === "retraction")) {
    reasons.push("retracted requires explicit publisher retraction evidence");
  }
  if (transition.to === "confirmed-authoritative" && !transition.evidence.some((item) => item.authority === "authoritative")) {
    reasons.push("confirmed-authoritative requires explicit authoritative methodology evidence");
  }
  if (transition.to === "corroborated") {
    const independentSources = new Set(
      transition.evidence
        .filter((item) => item.independence === "independent" && item.authority !== "contextual")
        .map((item) => normalizedFamilyKey(item.source))
        .filter((source) => source !== "unknown"),
    );
    if (independentSources.size < 2) {
      reasons.push("corroborated requires evidence from at least two independent non-contextual source families");
    }
  }
  if (transition.to === "contested" && !/contradict|disagree|conflict|inconsistent/i.test(transition.reason)) {
    reasons.push("contested transitions must explicitly identify contradiction or disagreement evidence");
  }
  return { valid: reasons.length === 0, reasons };
}

/* ------------------------------------------------------------------------- */
/* Contextual-domain guardrails and overclaiming scan                         */
/* ------------------------------------------------------------------------- */

export function verificationContextForIncident(event: ConflictEvent): {
  taxonomyVersion: string;
  state: UnifiedVerificationState;
  stateLabel: string;
  supportScore: number;
  note: string;
} {
  const assessment = getIncidentEvidenceAssessment(event);
  return {
    taxonomyVersion: assessment.taxonomyVersion,
    state: assessment.state,
    stateLabel: assessment.stateLabel,
    supportScore: assessment.supportScore,
    note: "Convergence classifications describe co-occurrence geometry only and never raise or lower this incident verification state.",
  };
}

/** Return phrases that would overclaim truth/causality. Negated cautionary uses are ignored. */
export function findOverclaimingLanguage(text: string): string[] {
  const findings: string[] = [];
  const patterns = [
    /\bconfirmed fact\b/gi,
    /\boperationally verified\b/gi,
    /\bcertified truth\b/gi,
    /\bproves? caus(?:e|ality|ation)\b/gi,
    /\bguaranteed to have occurred\b/gi,
    /\bverified incident\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      const prefix = text.slice(Math.max(0, index - 42), index).toLowerCase();
      const phrase = match[0].toLowerCase();
      const negated = /(?:never|not|no|without|rather than|instead of|cannot|can't|does not|do not)\s+(?:independently\s+|operationally\s+|a\s+|an\s+|be\s+|become\s+|mean\s+)?$/.test(prefix)
        || prefix.includes("never a ")
        || prefix.includes("not a ")
        || prefix.includes("never verified")
        || prefix.includes("not independently");
      if (!negated) findings.push(phrase);
    }
  }
  return [...new Set(findings)].sort();
}
