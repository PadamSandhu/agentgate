import type { EffectiveConstraints, SpendSnapshot } from '../shared/types.ts';

export interface BudgetCheckResult {
  allowed: boolean;
  code: string;
  reason: string;
}

export function evaluateBudgetLimits(
  snapshot: SpendSnapshot,
  constraints: EffectiveConstraints,
  spendDeltaCents: number,
  recentRateCount = 0,
  maxPerMinute = 120,
): BudgetCheckResult {
  if (constraints.maxInvocations !== null && snapshot.invocationCount + 1 > constraints.maxInvocations) {
    return {
      allowed: false,
      code: 'MAX_INVOCATIONS_EXCEEDED',
      reason: `Invocation count ${snapshot.invocationCount + 1} exceeds max_invocations ${constraints.maxInvocations}`,
    };
  }

  if (
    constraints.sessionSpendLimitCents !== null &&
    snapshot.cumulativeSpendCents + spendDeltaCents > constraints.sessionSpendLimitCents
  ) {
    return {
      allowed: false,
      code: 'SESSION_SPEND_LIMIT_EXCEEDED',
      reason: `Projected spend ${snapshot.cumulativeSpendCents + spendDeltaCents}c exceeds session_spend_limit_cents ${constraints.sessionSpendLimitCents}c`,
    };
  }

  if (recentRateCount >= maxPerMinute) {
    return {
      allowed: false,
      code: 'RATE_LIMIT_EXCEEDED',
      reason: `Agent exceeded ${maxPerMinute} invocations per minute window`,
    };
  }

  return {
    allowed: true,
    code: 'BUDGET_OK',
    reason: 'Within capability spend and invocation budgets',
  };
}

export function projectSpendSnapshot(
  snapshot: SpendSnapshot,
  constraints: EffectiveConstraints,
): SpendSnapshot {
  return {
    ...snapshot,
    spendLimitCents: constraints.sessionSpendLimitCents,
    maxInvocations: constraints.maxInvocations,
  };
}
