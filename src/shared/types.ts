export type DecisionType = 'allow' | 'step_up_consent' | 'deny';

export type ConsentStatus = 'pending' | 'approved' | 'denied' | 'consumed' | 'expired';

export type ConsentDecisionAction = 'approve_once' | 'approve_attenuated' | 'deny';

export type BlastSeverity = 'low' | 'medium' | 'high' | 'critical';

export type BlastCategory =
  | 'read_only'
  | 'financial_mutation'
  | 'external_egress'
  | 'destructive_write'
  | 'privilege_change'
  | 'baseline_anomaly';

export type CaveatOperator = 'in' | '==' | '<=' | '>=' | 'matches';

export interface MacaroonCaveat {
  id: string;
  predicate: string;
  addedBy: string;
  addedAt: number;
}

export interface MacaroonToken {
  version: 1;
  location: string;
  identifier: string;
  keyId: string;
  rootActor: string;
  caveats: MacaroonCaveat[];
  signature: string;
}

export interface ParsedCaveat {
  raw: string;
  kind:
    | 'tools'
    | 'arg'
    | 'expires_at'
    | 'max_invocations'
    | 'session_spend_limit_cents'
    | 'agent_id'
    | 'delegation_depth';
  operator: CaveatOperator;
  argPath?: string;
  value: string | number | string[];
}

export interface CaveatVerificationResult {
  valid: boolean;
  failedPredicate: string | null;
  reason: string | null;
  matchedSteps: number;
  provenance: string[];
  chainHashes: string[];
}

export interface EffectiveConstraints {
  allowedTools: string[] | null;
  expiresAt: number | null;
  maxInvocations: number | null;
  sessionSpendLimitCents: number | null;
  agentId: string | null;
  maxDelegationDepth: number | null;
  argUpperBounds: Record<string, number>;
  argLowerBounds: Record<string, number>;
  argEquals: Record<string, string>;
  argSets: Record<string, string[]>;
  argPatterns: Record<string, string>;
}

export interface ParameterDiff {
  field: string;
  baseline: string;
  actual: string;
  deviation: string;
}

export interface DryRunPreview {
  method: string;
  target: string;
  payload: Record<string, unknown>;
  reversible: boolean;
}

export interface BlastRadiusSummary {
  severity: BlastSeverity;
  category: BlastCategory;
  affectedResource: string;
  irreversibleEffects: string[];
  spendBeforeCents: number;
  spendAfterCents: number;
  spendLimitCents: number | null;
  parameterDiffs: ParameterDiff[];
  dryRunPreview: DryRunPreview;
}

export interface ToolRiskProfile {
  tool: string;
  riskTier: 'read' | 'mutate' | 'egress' | 'destructive';
  category: BlastCategory;
  requiresStepUp: boolean;
  defaultCostCents: number;
  baselineLimits: Record<string, number>;
  irreversibleEffects: string[];
  targetTemplate: string;
}

export interface SpendSnapshot {
  tokenId: string;
  invocationCount: number;
  cumulativeSpendCents: number;
  spendLimitCents: number | null;
  maxInvocations: number | null;
  lastUpdatedAt: number;
}

export interface InvocationRequest {
  tool: string;
  arguments: Record<string, unknown>;
  agentId: string;
  capabilityToken: string | MacaroonToken;
  consentId?: string;
  consentNonce?: string;
}

export interface PolicyEvaluationResult {
  decision: DecisionType;
  code: string;
  reason: string;
  tokenDigest: string;
  tokenId: string;
  provenance: string[];
  effectiveConstraints: EffectiveConstraints;
  spendSnapshot: SpendSnapshot;
  spendDeltaCents: number;
  blastRadius: BlastRadiusSummary | null;
  failedCaveat: string | null;
}

export interface ConsentRequestRecord {
  id: string;
  tokenId: string;
  tokenDigest: string;
  agentId: string;
  provenance: string[];
  toolName: string;
  arguments: Record<string, unknown>;
  canonicalArgsHash: string;
  caveats: MacaroonCaveat[];
  blastRadius: BlastRadiusSummary;
  status: ConsentStatus;
  decisionAction: ConsentDecisionAction | null;
  approverActor: string | null;
  decisionReason: string | null;
  attenuatedCaveats: string[];
  approvalNonce: string | null;
  createdAt: number;
  expiresAt: number;
  decidedAt: number | null;
  consumedAt: number | null;
}

export type ReceiptDecision =
  | 'allow'
  | 'step_up_consent'
  | 'approve_once'
  | 'approve_attenuated'
  | 'deny';

export interface AuditReceipt {
  id: string;
  sequence: number;
  timestamp: number;
  tokenDigest: string;
  tokenId: string;
  agentId: string;
  provenance: string[];
  toolName: string;
  canonicalArgsHash: string;
  decision: ReceiptDecision;
  reason: string;
  approverActor: string;
  consentId: string | null;
  spendDeltaCents: number;
  prevReceiptHash: string;
  receiptHash: string;
}

export interface ReceiptChainVerification {
  valid: boolean;
  count: number;
  headHash: string;
  brokenAtSequence: number | null;
  error: string | null;
}

export interface TokenRecordSummary {
  tokenId: string;
  keyId: string;
  rootActor: string;
  location: string;
  tokenDigest: string;
  caveatCount: number;
  provenance: string[];
  revoked: boolean;
  revokedAt: number | null;
  revokeReason: string | null;
  createdAt: number;
  serializedToken: string;
}

export type SseEventType =
  | 'consent.requested'
  | 'consent.decided'
  | 'invocation.allowed'
  | 'invocation.denied'
  | 'token.revoked';

export interface SseEventPayload {
  id: string;
  type: SseEventType;
  timestamp: number;
  data: Record<string, unknown>;
}
