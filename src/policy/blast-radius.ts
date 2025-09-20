import { formatCents } from '../shared/canonical.ts';
import type {
  BlastCategory,
  BlastRadiusSummary,
  BlastSeverity,
  DryRunPreview,
  ParameterDiff,
  ToolRiskProfile,
} from '../shared/types.ts';

function interpolateTarget(template: string, args: Record<string, unknown>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    const val = args[key];
    return val === undefined || val === null ? 'unknown' : String(val);
  });
}

export function computeParameterDiffs(
  profile: ToolRiskProfile,
  args: Record<string, unknown>,
): ParameterDiff[] {
  const diffs: ParameterDiff[] = [];
  for (const [field, baselineMax] of Object.entries(profile.baselineLimits)) {
    const actualVal = args[field];
    if (typeof actualVal === 'number' && Number.isFinite(actualVal) && actualVal > baselineMax) {
      const pct = Math.round(((actualVal - baselineMax) / Math.max(1, baselineMax)) * 100);
      const baselineStr =
        field.endsWith('_cents') ? `<= ${formatCents(baselineMax)}` : `<= ${baselineMax}`;
      const actualStr = field.endsWith('_cents') ? formatCents(actualVal) : String(actualVal);
      diffs.push({
        field,
        baseline: baselineStr,
        actual: actualStr,
        deviation: `+${pct}% above p95 baseline`,
      });
    }
  }
  return diffs;
}

export function buildDryRunPreview(
  toolName: string,
  profile: ToolRiskProfile,
  args: Record<string, unknown>,
): DryRunPreview {
  const method =
    profile.riskTier === 'read'
      ? 'GET'
      : profile.riskTier === 'destructive'
        ? 'DELETE'
        : 'POST';

  return {
    method,
    target: `mcp://tools/${toolName}`,
    payload: { ...args },
    reversible: profile.riskTier === 'read',
  };
}

export function buildBlastRadiusSummary(params: {
  toolName: string;
  profile: ToolRiskProfile;
  args: Record<string, unknown>;
  spendBeforeCents: number;
  spendDeltaCents: number;
  spendLimitCents: number | null;
}): BlastRadiusSummary {
  const { toolName, profile, args, spendBeforeCents, spendDeltaCents, spendLimitCents } = params;
  const parameterDiffs = computeParameterDiffs(profile, args);
  const spendAfterCents = spendBeforeCents + spendDeltaCents;

  const irreversibleEffects = [...profile.irreversibleEffects];
  if (spendDeltaCents > 0) {
    const currency = typeof args.currency === 'string' ? args.currency : 'USD';
    irreversibleEffects.unshift(
      `Commits ${formatCents(spendDeltaCents)} ${currency} against capability session budget`,
    );
  }

  let severity: BlastSeverity = 'low';
  let category: BlastCategory = profile.category;

  if (profile.riskTier === 'destructive') {
    severity = 'critical';
  } else if (profile.riskTier === 'egress') {
    severity = parameterDiffs.length > 0 ? 'critical' : 'high';
  } else if (profile.riskTier === 'mutate') {
    severity = parameterDiffs.length > 0 || spendDeltaCents >= 10000 ? 'high' : 'medium';
  } else if (parameterDiffs.length > 0) {
    severity = 'medium';
    category = 'baseline_anomaly';
  }

  return {
    severity,
    category,
    affectedResource: interpolateTarget(profile.targetTemplate, args),
    irreversibleEffects,
    spendBeforeCents,
    spendAfterCents,
    spendLimitCents,
    parameterDiffs,
    dryRunPreview: buildDryRunPreview(toolName, profile, args),
  };
}
