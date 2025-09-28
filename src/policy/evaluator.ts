import { computeEffectiveConstraints, evaluateCaveats } from '../crypto/caveats.ts';
import {
  computeDelegationDepth,
  computeTokenDigest,
  extractProvenance,
  verifyMacaroonSignature,
} from '../crypto/macaroon.ts';
import type { MacaroonToken, PolicyEvaluationResult, SpendSnapshot } from '../shared/types.ts';
import { buildBlastRadiusSummary } from './blast-radius.ts';
import { evaluateBudgetLimits, projectSpendSnapshot } from './budget-tracker.ts';
import { extractSpendDeltaCents, isToolBlocked, resolveToolProfile } from './profiles.ts';

export interface PolicyEvaluationInput {
  tool: string;
  arguments: Record<string, unknown>;
  agentId: string;
  token: MacaroonToken;
  rootKey: string | null;
  revoked: boolean;
  spendSnapshot: SpendSnapshot;
  nowSeconds?: number;
  recentRateCount?: number;
}

export function evaluatePolicy(input: PolicyEvaluationInput): PolicyEvaluationResult {
  const { tool, arguments: args, agentId, token, rootKey, revoked } = input;
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tokenDigest = computeTokenDigest(token);
  const provenance = extractProvenance(token);
  const effectiveConstraints = computeEffectiveConstraints(token.caveats);
  const projectedSnapshot = projectSpendSnapshot(input.spendSnapshot, effectiveConstraints);
  const profile = resolveToolProfile(tool);
  const spendDeltaCents = extractSpendDeltaCents(tool, args, profile);

  const deny = (code: string, reason: string, failedCaveat: string | null = null): PolicyEvaluationResult => ({
    decision: 'deny',
    code,
    reason,
    tokenDigest,
    tokenId: token.identifier,
    provenance,
    effectiveConstraints,
    spendSnapshot: projectedSnapshot,
    spendDeltaCents,
    blastRadius: null,
    failedCaveat,
  });

  if (!rootKey) return deny('UNKNOWN_KEY_ID', `Unknown signing keyId "${token.keyId}"`);

  const sigResult = verifyMacaroonSignature(token, rootKey);
  if (!sigResult.valid) {
    return deny('INVALID_MACAROON_SIGNATURE', sigResult.error ?? 'Macaroon HMAC signature mismatch');
  }
  if (revoked) return deny('TOKEN_REVOKED', `Capability token "${token.identifier}" has been revoked`);
  if (isToolBlocked(tool)) return deny('BLOCKED_TOOL_PATTERN', `Tool "${tool}" matches blocked execution pattern`);

  const caveatOutcome = evaluateCaveats(token.caveats, {
    tool,
    arguments: args,
    agentId,
    nowSeconds,
    currentInvocations: input.spendSnapshot.invocationCount,
    currentSpendCents: input.spendSnapshot.cumulativeSpendCents,
    proposedSpendCents: spendDeltaCents,
    delegationDepth: computeDelegationDepth(token),
  });
  if (!caveatOutcome.ok) {
    return deny('CAVEAT_VIOLATION', caveatOutcome.reason ?? 'Capability caveat violation', caveatOutcome.failedPredicate);
  }

  const budgetOutcome = evaluateBudgetLimits(
    input.spendSnapshot,
    effectiveConstraints,
    spendDeltaCents,
    input.recentRateCount ?? 0,
  );
  if (!budgetOutcome.allowed) return deny(budgetOutcome.code, budgetOutcome.reason);

  const blastRadius = buildBlastRadiusSummary({
    toolName: tool,
    profile,
    args,
    spendBeforeCents: input.spendSnapshot.cumulativeSpendCents,
    spendDeltaCents,
    spendLimitCents: effectiveConstraints.sessionSpendLimitCents,
  });

  const exceedsBaseline = blastRadius.parameterDiffs.length > 0;
  if (profile.requiresStepUp || exceedsBaseline) {
    return {
      decision: 'step_up_consent',
      code: 'STEP_UP_CONSENT_REQUIRED',
      reason: exceedsBaseline
        ? `Tool "${tool}" exceeds baseline parameters and requires human approval`
        : `Mutating/egress tool "${tool}" requires step-up human consent`,
      tokenDigest,
      tokenId: token.identifier,
      provenance,
      effectiveConstraints,
      spendSnapshot: projectedSnapshot,
      spendDeltaCents,
      blastRadius,
      failedCaveat: null,
    };
  }

  return {
    decision: 'allow',
    code: 'POLICY_ALLOWED',
    reason: `Read-only tool "${tool}" satisfied all capability caveats and budgets`,
    tokenDigest,
    tokenId: token.identifier,
    provenance,
    effectiveConstraints,
    spendSnapshot: projectedSnapshot,
    spendDeltaCents,
    blastRadius,
    failedCaveat: null,
  };
}
