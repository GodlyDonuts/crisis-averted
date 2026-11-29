import type { UnifiedEvidenceAssessment } from "@/types/conflict";
import { VERIFICATION_STATE_META } from "@/lib/evidenceConfidence";

interface VerificationBadgeProps {
  assessment: UnifiedEvidenceAssessment;
  compact?: boolean;
  className?: string;
}

/** Concise unified evidence-state badge. The label is evidence structure, never a truth claim. */
export function VerificationBadge({ assessment, compact = false, className = "" }: VerificationBadgeProps) {
  const meta = VERIFICATION_STATE_META[assessment.state];
  const factorText = assessment.factors
    .map((factor) => `${factor.key} ${factor.score}/${factor.maxScore}`)
    .join(" · ");
  const penaltyText = assessment.penalties.length > 0
    ? ` Penalties: ${assessment.penalties.map((penalty) => `${penalty.key} -${penalty.points}`).join(" · ")}.`
    : " No contradiction/provenance penalties.";
  const title = `${meta.label}: ${assessment.reasons[0]}\n\nEvidence support ${assessment.supportScore}/100 (${assessment.supportBand}; deterministic arithmetic, not probability).\nFactors: ${factorText}.${penaltyText}\n\n${meta.description}`;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono uppercase tracking-[0.11em] ${compact ? "text-[8px]" : "text-[9px]"} ${className}`}
      style={{ borderColor: `${meta.color}66`, backgroundColor: meta.softColor, color: meta.color }}
      title={title}
    >
      <span className="truncate">{compact ? meta.shortLabel : `${meta.shortLabel} · ${assessment.supportScore}`}</span>
    </span>
  );
}
