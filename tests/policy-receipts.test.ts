import { describe, expect, it } from 'vitest';
import { attenuateMacaroon, computeTokenDigest, mintMacaroon } from '../src/crypto/macaroon.ts';
import { createReceipt, GENESIS_RECEIPT_HASH, verifyReceiptChain } from '../src/crypto/receipts.ts';
import { evaluatePolicy } from '../src/policy/evaluator.ts';
import type { SpendSnapshot } from '../src/shared/types.ts';

const ROOT_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

function baseSnapshot(tokenId: string): SpendSnapshot {
  return {
    tokenId,
    invocationCount: 0,
    cumulativeSpendCents: 10000,
    spendLimitCents: 50000,
    maxInvocations: 5,
    lastUpdatedAt: Date.now(),
  };
}

describe('Policy firewall, blast-radius classifier & hash-chained receipts', () => {
  it('allows compliant read-only tool calls within caveats', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get, refunds.create]'],
    });
    const res = evaluatePolicy({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'planner-agent',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
    });

    expect(res.decision).toBe('allow');
    expect(res.code).toBe('POLICY_ALLOWED');
    expect(res.blastRadius?.severity).toBe('low');
  });

  it('triggers step_up_consent with blast-radius summary and parameter diff for mutating calls', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: [
        'tools in [orders.get, refunds.create]',
        'session_spend_limit_cents <= 50000',
      ],
    });
    const worker = attenuateMacaroon(root, 'refund-worker', [
      'arg.amount_cents <= 15000',
      'arg.currency == USD',
    ]);

    const res = evaluatePolicy({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 12500, currency: 'USD' },
      agentId: 'refund-worker',
      token: worker,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(worker.identifier),
    });

    expect(res.decision).toBe('step_up_consent');
    expect(res.blastRadius).not.toBeNull();
    expect(res.blastRadius?.severity).toBe('high');
    expect(res.blastRadius?.affectedResource).toBe('order:ord_9481');
    expect(res.blastRadius?.spendBeforeCents).toBe(10000);
    expect(res.blastRadius?.spendAfterCents).toBe(22500);
    expect(res.blastRadius?.spendLimitCents).toBe(50000);
    expect(res.blastRadius?.parameterDiffs[0].field).toBe('amount_cents');
    expect(res.blastRadius?.dryRunPreview.target).toBe('mcp://tools/refunds.create');
  });

  it('escalates anomalous read-only baseline spikes to step_up_consent', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.list]'],
    });

    const res = evaluatePolicy({
      tool: 'orders.list',
      arguments: { limit: 250 },
      agentId: 'planner-agent',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
    });

    expect(res.decision).toBe('step_up_consent');
    expect(res.blastRadius?.category).toBe('baseline_anomaly');
    expect(res.blastRadius?.parameterDiffs[0].field).toBe('limit');
  });

  it('denies revoked tokens, blocked tool patterns, and spend cap exhaustion', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: [
        'tools in [orders.get, refunds.create, shell.exec]',
        'session_spend_limit_cents <= 15000',
      ],
    });

    const revokedRes = evaluatePolicy({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'worker',
      token,
      rootKey: ROOT_KEY,
      revoked: true,
      spendSnapshot: baseSnapshot(token.identifier),
    });
    expect(revokedRes.decision).toBe('deny');
    expect(revokedRes.code).toBe('TOKEN_REVOKED');

    const blockedRes = evaluatePolicy({
      tool: 'shell.exec',
      arguments: { cmd: 'env' },
      agentId: 'worker',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
    });
    expect(blockedRes.decision).toBe('deny');
    expect(blockedRes.code).toBe('BLOCKED_TOOL_PATTERN');

    const budgetRes = evaluatePolicy({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 8000 },
      agentId: 'worker',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
    });
    expect(budgetRes.decision).toBe('deny');
    expect(budgetRes.code).toBe('CAVEAT_VIOLATION');
  });

  it('creates verifiable hash-chained receipts and detects any tampering', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
    });
    const tokenDigest = computeTokenDigest(token);

    const r1 = createReceipt({
      sequence: 1,
      timestamp: 1700000000000,
      tokenDigest,
      tokenId: token.identifier,
      agentId: 'planner-agent',
      provenance: ['user:alice.chen@northstar-pay.io', 'planner-agent'],
      toolName: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      decision: 'allow',
      reason: 'Read-only call allowed',
      approverActor: 'policy-firewall',
      prevReceiptHash: GENESIS_RECEIPT_HASH,
    });

    const r2 = createReceipt({
      sequence: 2,
      timestamp: 1700000005000,
      tokenDigest,
      tokenId: token.identifier,
      agentId: 'refund-worker',
      provenance: ['user:alice.chen@northstar-pay.io', 'planner-agent', 'refund-worker'],
      toolName: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 12500 },
      decision: 'approve_once',
      reason: 'Human approved once',
      approverActor: 'human:alice.chen@northstar-pay.io',
      consentId: 'cns_1234',
      spendDeltaCents: 12500,
      prevReceiptHash: r1.receiptHash,
    });

    const ok = verifyReceiptChain([r1, r2]);
    expect(ok.valid).toBe(true);
    expect(ok.count).toBe(2);
    expect(ok.headHash).toBe(r2.receiptHash);

    const tamperedDecision = verifyReceiptChain([r1, { ...r2, decision: 'deny' }]);
    expect(tamperedDecision.valid).toBe(false);
    expect(tamperedDecision.brokenAtSequence).toBe(2);

    const tamperedArgs = verifyReceiptChain([
      { ...r1, canonicalArgsHash: 'f'.repeat(64) },
      r2,
    ]);
    expect(tamperedArgs.valid).toBe(false);
    expect(tamperedArgs.brokenAtSequence).toBe(1);

    const sequenceGap = verifyReceiptChain([r1, { ...r2, sequence: 3 }]);
    expect(sequenceGap.valid).toBe(false);
    expect(sequenceGap.error).toContain('Sequence gap');
  });

  it('classifies destructive writes as critical and enforces per-minute rate limits', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [records.delete, orders.get]'],
    });

    const criticalRes = evaluatePolicy({
      tool: 'records.delete',
      arguments: { table: 'ledger_entries', record_id: 'rec_991' },
      agentId: 'cleanup-agent',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
    });
    expect(criticalRes.decision).toBe('step_up_consent');
    expect(criticalRes.blastRadius?.severity).toBe('critical');
    expect(criticalRes.blastRadius?.affectedResource).toBe('table:ledger_entries:rec_991');
    expect(criticalRes.blastRadius?.dryRunPreview.method).toBe('DELETE');

    const rateRes = evaluatePolicy({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'poller-agent',
      token,
      rootKey: ROOT_KEY,
      revoked: false,
      spendSnapshot: baseSnapshot(token.identifier),
      recentRateCount: 150,
    });
    expect(rateRes.decision).toBe('deny');
    expect(rateRes.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
