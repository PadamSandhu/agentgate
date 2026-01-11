import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentGateClient } from '../src/sdk/client.ts';
import { createAgentGateApp, seedDefaultFixtures } from '../src/server/app.ts';
import { AgentGateStore } from '../src/server/store.ts';
import type { SseEventBus } from '../src/server/sse.ts';

describe('Hono proxy API, sql.js store, consent lifecycle & SSE', () => {
  let store: AgentGateStore;
  let bus: SseEventBus;
  let app: ReturnType<typeof createAgentGateApp>['app'];
  let client: AgentGateClient;

  beforeEach(async () => {
    store = await AgentGateStore.create(':memory:');
    const instance = createAgentGateApp(store);
    app = instance.app;
    bus = instance.bus;
    client = new AgentGateClient('http://agentgate.test', (url, init) => {
      const parsed = new URL(url);
      return Promise.resolve(app.request(parsed.pathname + parsed.search, init));
    });
  });

  afterEach(() => {
    store.close();
  });

  it('serves health check and mint/attenuate/inspect lifecycle', async () => {
    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string; chainValid: boolean };
    expect(health.status).toBe('ok');
    expect(health.chainValid).toBe(true);

    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: ['tools in [orders.get, refunds.create]', 'session_spend_limit_cents <= 30000'],
      ttlSeconds: 3600,
    });

    const attRes = await app.request('/api/v1/tokens/attenuate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: minted.serializedToken,
        addedBy: 'refund-worker',
        caveats: ['arg.amount_cents <= 15000', 'arg.currency == USD'],
      }),
    });
    expect(attRes.status).toBe(201);
    const attBody = (await attRes.json()) as { serializedToken: string; provenance: string[] };
    expect(attBody.provenance).toEqual(['user:alice.chen@northstar-pay.io', 'refund-worker']);

    const inspectRes = await app.request('/api/v1/tokens/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: attBody.serializedToken }),
    });
    expect(inspectRes.status).toBe(200);
    const inspected = (await inspectRes.json()) as { signatureValid: boolean; revoked: boolean };
    expect(inspected.signatureValid).toBe(true);
    expect(inspected.revoked).toBe(false);
  });

  it('executes allow calls and enforces step-up consent + single-use nonce replay protection', async () => {
    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: [
        'tools in [orders.get, refunds.create]',
        'session_spend_limit_cents <= 25000',
      ],
      ttlSeconds: 3600,
    });

    const readOut = await client.invokeTool({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'planner-agent',
      capabilityToken: minted.serializedToken,
    });
    expect(readOut.status).toBe('executed');
    expect(readOut.decision).toBe('allow');

    const worker = client.attenuateLocally(minted.token, 'refund-worker', [
      'tools in [refunds.create]',
      'arg.amount_cents <= 15000',
      'arg.currency == USD',
      'arg.recipient_domain in [trusted.io]',
      'max_invocations <= 4',
    ]);

    const stepUpOut = await client.invokeTool({
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12500,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      capabilityToken: worker.serializedToken,
    });
    expect(stepUpOut.status).toBe('step_up_required');
    expect(stepUpOut.consentId).toBeDefined();

    const decided = await client.decideConsent(stepUpOut.consentId!, {
      action: 'approve_once',
      approverActor: 'human:alice.chen@northstar-pay.io',
      reason: 'Confirmed duplicate billing',
    });
    expect(decided.consent.status).toBe('approved');
    expect(decided.consent.approvalNonce).toBeTruthy();

    const doubleDecide = await app.request(`/api/v1/consents/${stepUpOut.consentId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'deny',
        approverActor: 'human:bob@northstar-pay.io',
      }),
    });
    expect(doubleDecide.status).toBe(409);

    const wrongNonce = await client.invokeTool({
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12500,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      capabilityToken: worker.serializedToken,
      consentId: stepUpOut.consentId,
      consentNonce: 'nce_wrong_0000',
    });
    expect(wrongNonce.status).toBe('denied');
    expect(wrongNonce.code).toBe('INVALID_CONSENT_NONCE');

    const missingNonce = await client.invokeTool({
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12500,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      capabilityToken: worker.serializedToken,
      consentId: stepUpOut.consentId,
    });
    expect(missingNonce.status).toBe('denied');
    expect(missingNonce.code).toBe('INVALID_CONSENT_NONCE');

    const executed = await client.invokeTool({
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12500,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      capabilityToken: worker.serializedToken,
      consentId: stepUpOut.consentId,
      consentNonce: decided.consent.approvalNonce!,
    });
    expect(executed.status).toBe('executed');
    expect(executed.code).toBe('EXECUTED_WITH_CONSENT');

    const replay = await client.invokeTool({
      tool: 'refunds.create',
      arguments: {
        order_id: 'ord_9481',
        amount_cents: 12500,
        currency: 'USD',
        recipient_domain: 'trusted.io',
      },
      agentId: 'refund-worker',
      capabilityToken: worker.serializedToken,
      consentId: stepUpOut.consentId,
      consentNonce: decided.consent.approvalNonce!,
    });
    expect(replay.status).toBe('denied');
    expect(replay.code).toBe('CONSENT_REPLAY_DETECTED');
  });

  it('enforces approve_attenuated extra caveats and blocks tampered/revoked tokens', async () => {
    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: ['tools in [refunds.create]'],
      ttlSeconds: 3600,
    });

    const stepUp = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9512', amount_cents: 9000, currency: 'USD' },
      agentId: 'refund-worker',
      capabilityToken: minted.serializedToken,
    });
    expect(stepUp.status).toBe('step_up_required');

    const decided = await client.decideConsent(stepUp.consentId!, {
      action: 'approve_attenuated',
      approverActor: 'human:alice.chen@northstar-pay.io',
      attenuatedCaveats: ['arg.amount_cents <= 5000'],
    });
    expect(decided.consent.status).toBe('approved');

    const rejectedOverAttenuated = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9512', amount_cents: 9000, currency: 'USD' },
      agentId: 'refund-worker',
      capabilityToken: minted.serializedToken,
      consentId: stepUp.consentId,
      consentNonce: decided.consent.approvalNonce!,
    });
    expect(rejectedOverAttenuated.status).toBe('denied');
    expect(rejectedOverAttenuated.code).toBe('ATTENUATED_CAVEAT_VIOLATION');

    const tamperedToken = {
      ...minted.token,
      caveats: [],
    };
    const tamperedRes = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9512', amount_cents: 1000 },
      agentId: 'refund-worker',
      capabilityToken: tamperedToken,
    });
    expect(tamperedRes.status).toBe('denied');
    expect(tamperedRes.code).toBe('INVALID_MACAROON_SIGNATURE');

    await client.revokeToken(minted.tokenId, 'incident_response');
    const revokedRes = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9512', amount_cents: 1000 },
      agentId: 'refund-worker',
      capabilityToken: minted.serializedToken,
    });
    expect(revokedRes.status).toBe('denied');
    expect(revokedRes.code).toBe('TOKEN_REVOKED');
  });

  it('verifies receipt chain integrity and detects SQL-level row tampering', async () => {
    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: ['tools in [orders.get]'],
    });
    await client.invokeTool({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      agentId: 'planner-agent',
      capabilityToken: minted.serializedToken,
    });
    await client.invokeTool({
      tool: 'orders.get',
      arguments: { order_id: 'ord_9512' },
      agentId: 'planner-agent',
      capabilityToken: minted.serializedToken,
    });

    const verified = await client.verifyReceipts();
    expect(verified.verification.valid).toBe(true);
    expect(verified.receiptCount).toBe(2);

    store.getDatabase().run("UPDATE receipts SET decision = 'deny' WHERE sequence = 1");
    const tampered = await client.verifyReceipts();
    expect(tampered.verification.valid).toBe(false);
    expect(tampered.verification.brokenAtSequence).toBe(1);
  });

  it('streams SSE events on GET /api/v1/events', async () => {
    bus.publish('consent.requested', { consentId: 'cns_demo_1', tool: 'refunds.create' });
    const res = await app.request('/api/v1/events?once=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const body = await res.text();
    expect(body).toContain('event: connected');
    expect(body).toContain('event: consent.requested');
    expect(body).toContain('cns_demo_1');
  });

  it('rejects consent execution when invocation arguments change after approval', async () => {
    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: ['tools in [refunds.create]'],
    });
    const stepUp = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 4500, currency: 'USD' },
      agentId: 'refund-worker',
      capabilityToken: minted.serializedToken,
    });
    const approved = await client.decideConsent(stepUp.consentId!, {
      action: 'approve_once',
      approverActor: 'human:alice.chen@northstar-pay.io',
    });

    const mutated = await client.invokeTool({
      tool: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 9500, currency: 'USD' },
      agentId: 'refund-worker',
      capabilityToken: minted.serializedToken,
      consentId: stepUp.consentId,
      consentNonce: approved.consent.approvalNonce!,
    });
    expect(mutated.status).toBe('denied');
    expect(mutated.code).toBe('CONSENT_ARGS_MISMATCH');
  });

  it('handles human deny consent decisions and blocks subsequent execution', async () => {
    const minted = await client.mintToken({
      rootActor: 'user:alice.chen@northstar-pay.io',
      caveats: ['tools in [payouts.transfer]'],
    });
    const stepUp = await client.invokeTool({
      tool: 'payouts.transfer',
      arguments: { amount_cents: 18000, currency: 'USD', recipient_domain: 'trusted.io' },
      agentId: 'payout-worker',
      capabilityToken: minted.serializedToken,
    });
    const denied = await client.decideConsent(stepUp.consentId!, {
      action: 'deny',
      approverActor: 'human:alice.chen@northstar-pay.io',
      reason: 'Recipient payout flagged for manual review',
    });
    expect(denied.consent.status).toBe('denied');

    const retry = await client.invokeTool({
      tool: 'payouts.transfer',
      arguments: { amount_cents: 18000, currency: 'USD', recipient_domain: 'trusted.io' },
      agentId: 'payout-worker',
      capabilityToken: minted.serializedToken,
      consentId: stepUp.consentId,
    });
    expect(retry.status).toBe('denied');
    expect(retry.code).toBe('CONSENT_DENIED');
  });

  it('seeds realistic initial delegation fixtures idempotently', async () => {
    seedDefaultFixtures(store, bus);
    seedDefaultFixtures(store, bus);
    const health = (await (await app.request('/api/health')).json()) as {
      pendingConsents: number;
      receiptCount: number;
      chainValid: boolean;
    };
    expect(health.pendingConsents).toBe(1);
    expect(health.receiptCount).toBe(2);
    expect(health.chainValid).toBe(true);
  });
});
