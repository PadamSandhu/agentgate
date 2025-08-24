import { describe, expect, it } from 'vitest';
import {
  computeEffectiveConstraints,
  evaluateCaveats,
  parseCaveat,
} from '../src/crypto/caveats.ts';
import {
  attenuateMacaroon,
  computeDelegationDepth,
  deserializeMacaroon,
  extractProvenance,
  mintMacaroon,
  serializeMacaroon,
  verifyMacaroonSignature,
} from '../src/crypto/macaroon.ts';

const ROOT_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Macaroon cryptographic engine & caveat attenuation', () => {
  it('mints and verifies a root Macaroon token with initial caveats', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get, refunds.create]', 'session_spend_limit_cents <= 50000'],
    });

    const sig = verifyMacaroonSignature(token, ROOT_KEY);
    expect(sig.valid).toBe(true);
    expect(sig.chainHashes).toHaveLength(3);
    expect(extractProvenance(token)).toEqual(['user:alice.chen@northstar-pay.io']);
  });

  it('supports zero-server subagent attenuation without root key', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get, refunds.create, payouts.transfer]'],
    });

    const planner = attenuateMacaroon(root, 'planner-agent', [
      'tools in [orders.get, refunds.create]',
      'arg.currency == USD',
    ]);
    const worker = attenuateMacaroon(planner, 'refund-worker', [
      'arg.amount_cents <= 15000',
      'arg.recipient_domain in [trusted.io]',
    ]);

    expect(verifyMacaroonSignature(worker, ROOT_KEY).valid).toBe(true);
    expect(extractProvenance(worker)).toEqual([
      'user:alice.chen@northstar-pay.io',
      'planner-agent',
      'refund-worker',
    ]);
    expect(computeDelegationDepth(worker)).toBe(2);
  });

  it('rejects signature when a caveat is stripped or edited', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get, refunds.create]'],
    });
    const worker = attenuateMacaroon(root, 'refund-worker', ['arg.amount_cents <= 15000']);

    const stripped = {
      ...worker,
      caveats: worker.caveats.slice(0, 1),
    };
    expect(verifyMacaroonSignature(stripped, ROOT_KEY).valid).toBe(false);

    const edited = {
      ...worker,
      caveats: worker.caveats.map((c, idx) =>
        idx === 1 ? { ...c, predicate: 'arg.amount_cents <= 999999' } : c,
      ),
    };
    expect(verifyMacaroonSignature(edited, ROOT_KEY).valid).toBe(false);
  });

  it('rejects signature when actor provenance or identifier is tampered', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get]'],
    });
    const spoofed = {
      ...root,
      caveats: [{ ...root.caveats[0], addedBy: 'admin:root' }],
    };
    expect(verifyMacaroonSignature(spoofed, ROOT_KEY).valid).toBe(false);

    const wrongId = { ...root, identifier: 'tok_forged_1234' };
    expect(verifyMacaroonSignature(wrongId, ROOT_KEY).valid).toBe(false);
  });

  it('prevents monotonic widening during subagent attenuation', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: [
        'tools in [orders.get, refunds.create]',
        'arg.amount_cents <= 15000',
        'session_spend_limit_cents <= 50000',
      ],
    });

    expect(() =>
      attenuateMacaroon(root, 'rogue-agent', ['arg.amount_cents <= 25000']),
    ).toThrow(/widen/i);
    expect(() =>
      attenuateMacaroon(root, 'rogue-agent', ['tools in [orders.get, records.delete]']),
    ).toThrow(/widen/i);
    expect(() =>
      attenuateMacaroon(root, 'rogue-agent', ['session_spend_limit_cents <= 90000']),
    ).toThrow(/widen/i);
  });

  it('round-trips serialized base64url Macaroon tokens cleanly', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['arg.order_id matches ^ord_[0-9]+$'],
    });
    const encoded = serializeMacaroon(token);
    const decoded = deserializeMacaroon(encoded);
    expect(decoded).toEqual(token);
    expect(verifyMacaroonSignature(decoded, ROOT_KEY).valid).toBe(true);
  });

  it('enforces numeric bounds, set membership, regex, expiry, invocations, and spend cap', () => {
    const nowSec = 1750000000;
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: [
        'tools in [orders.get, refunds.create]',
        'arg.amount_cents <= 15000',
        'arg.amount_cents >= 100',
        'arg.currency == USD',
        'arg.recipient_domain in [trusted.io, partner.dev]',
        'arg.order_id matches ^ord_[0-9]+$',
        `expires_at <= ${nowSec + 60}`,
        'max_invocations <= 2',
        'session_spend_limit_cents <= 20000',
        'agent_id == refund-worker',
      ],
    });

    const baseCtx = {
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12000,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      nowSeconds: nowSec,
      currentInvocations: 0,
      currentSpendCents: 0,
      proposedSpendCents: 12000,
      delegationDepth: 0,
    };

    expect(evaluateCaveats(token.caveats, baseCtx).ok).toBe(true);
    expect(
      evaluateCaveats(token.caveats, { ...baseCtx, nowSeconds: nowSec + 120 }).failedPredicate,
    ).toContain('expires_at');
    expect(
      evaluateCaveats(token.caveats, { ...baseCtx, currentInvocations: 2 }).failedPredicate,
    ).toContain('max_invocations');
    expect(
      evaluateCaveats(token.caveats, { ...baseCtx, currentSpendCents: 10000 }).failedPredicate,
    ).toContain('session_spend_limit_cents');
    expect(
      evaluateCaveats(token.caveats, { ...baseCtx, agentId: 'other-agent' }).failedPredicate,
    ).toContain('agent_id');
    expect(
      evaluateCaveats(token.caveats, {
        ...baseCtx,
        arguments: { ...baseCtx.arguments, recipient_domain: 'untrusted.xyz' },
      }).failedPredicate,
    ).toContain('recipient_domain');
    expect(
      evaluateCaveats(token.caveats, {
        ...baseCtx,
        arguments: { ...baseCtx.arguments, order_id: 'bad-id' },
      }).failedPredicate,
    ).toContain('order_id');
  });

  it('computes effective intersected constraints across chained caveats', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: [
        'tools in [orders.get, refunds.create, payouts.transfer]',
        'session_spend_limit_cents <= 50000',
      ],
    });
    const child = attenuateMacaroon(root, 'planner-agent', [
      'tools in [orders.get, refunds.create]',
      'session_spend_limit_cents <= 20000',
      'arg.amount_cents <= 15000',
    ]);
    const effective = computeEffectiveConstraints(child.caveats);
    expect(effective.allowedTools).toEqual(['orders.get', 'refunds.create']);
    expect(effective.sessionSpendLimitCents).toBe(20000);
    expect(effective.argUpperBounds.amount_cents).toBe(15000);
    expect(() => parseCaveat('invalid syntax here')).toThrow();
  });

  it('enforces delegation_depth limit across multi-hop agent handoffs', () => {
    const root = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['delegation_depth <= 1'],
    });
    const hop1 = attenuateMacaroon(root, 'planner-agent', ['tools in [orders.get]']);
    const hop2 = attenuateMacaroon(hop1, 'refund-worker', ['arg.order_id matches ^ord_']);

    const ok1 = evaluateCaveats(hop1.caveats, {
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'planner-agent',
      nowSeconds: 1700000000,
      currentInvocations: 0,
      currentSpendCents: 0,
      proposedSpendCents: 0,
      delegationDepth: computeDelegationDepth(hop1),
    });
    expect(ok1.ok).toBe(true);

    const fail2 = evaluateCaveats(hop2.caveats, {
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'refund-worker',
      nowSeconds: 1700000000,
      currentInvocations: 0,
      currentSpendCents: 0,
      proposedSpendCents: 0,
      delegationDepth: computeDelegationDepth(hop2),
    });
    expect(fail2.ok).toBe(false);
    expect(fail2.failedPredicate).toBe('delegation_depth <= 1');
  });

  it('derives recipient_domain from email or URL when explicit domain is omitted', () => {
    const token = mintMacaroon({
      rootKey: ROOT_KEY,
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['arg.recipient_domain in [trusted.io]'],
    });

    const allowed = evaluateCaveats(token.caveats, {
      tool: 'email.send',
      arguments: { recipient: 'ops@trusted.io' },
      agentId: 'notifier',
      nowSeconds: 1700000000,
      currentInvocations: 0,
      currentSpendCents: 0,
      proposedSpendCents: 0,
      delegationDepth: 0,
    });
    expect(allowed.ok).toBe(true);

    const denied = evaluateCaveats(token.caveats, {
      tool: 'webhooks.register',
      arguments: { url: 'https://hooks.external.dev/cb' },
      agentId: 'notifier',
      nowSeconds: 1700000000,
      currentInvocations: 0,
      currentSpendCents: 0,
      proposedSpendCents: 0,
      delegationDepth: 0,
    });
    expect(denied.ok).toBe(false);
  });
});
