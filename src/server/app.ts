import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { attenuateMacaroon, mintMacaroon } from '../crypto/macaroon.ts';
import { verifyReceiptChain } from '../crypto/receipts.ts';
import { evaluatePolicy } from '../policy/evaluator.ts';
import { createProxyRoutes } from './routes-proxy.ts';
import { createTokenRoutes } from './routes-tokens.ts';
import { SseEventBus } from './sse.ts';
import type { AgentGateStore } from './store.ts';

export interface AppInstance {
  app: Hono;
  store: AgentGateStore;
  bus: SseEventBus;
}

export function createAgentGateApp(store: AgentGateStore, bus = new SseEventBus()): AppInstance {
  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/api/health', (c) => {
    const receipts = store.listReceipts();
    const chain = verifyReceiptChain(receipts);
    return c.json({
      status: 'ok',
      service: 'agentgate',
      receiptCount: receipts.length,
      chainValid: chain.valid,
      pendingConsents: store.listConsents('pending').length,
      timestamp: Date.now(),
    });
  });

  app.route('/api/v1', createTokenRoutes(store, bus));
  app.route('/api/v1', createProxyRoutes(store, bus));

  return { app, store, bus };
}

export function seedDefaultFixtures(store: AgentGateStore, bus: SseEventBus): void {
  if (store.listTokens().length > 0 || store.listConsents().length > 0) {
    return;
  }

  const { keyId, secretHex } = store.ensureDefaultRootKey();
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;

  const rootToken = mintMacaroon({
    rootKey: secretHex,
    keyId,
    rootActor: 'user:alice.chen@northstar-pay.io',
    location: 'https://agentgate.northstar-pay.io',
    predicates: [
      'tools in [orders.get, orders.list, refunds.create, payouts.transfer]',
      'session_spend_limit_cents <= 50000',
      `expires_at <= ${expiresAt}`,
    ],
  });
  store.saveTokenRecord(rootToken);

  const plannerToken = attenuateMacaroon(rootToken, 'planner-agent', [
    'tools in [orders.get, refunds.create]',
    'max_invocations <= 5',
  ]);
  store.saveTokenRecord(plannerToken);

  const workerToken = attenuateMacaroon(plannerToken, 'refund-worker', [
    'tools in [refunds.create]',
    'arg.currency == USD',
    'arg.amount_cents <= 15000',
    'arg.recipient_domain in [trusted.io, northstar-pay.io]',
  ]);
  store.saveTokenRecord(workerToken);

  const readEval = evaluatePolicy({
    tool: 'orders.get',
    arguments: { order_id: 'ord_9481' },
    agentId: 'planner-agent',
    token: plannerToken,
    rootKey: secretHex,
    revoked: false,
    spendSnapshot: store.getSpendSnapshot(plannerToken.identifier),
  });
  store.recordUsage(plannerToken.identifier, 'planner-agent', 0);
  store.appendReceipt({
    tokenDigest: readEval.tokenDigest,
    tokenId: readEval.tokenId,
    agentId: 'planner-agent',
    provenance: readEval.provenance,
    toolName: 'orders.get',
    arguments: { order_id: 'ord_9481' },
    decision: 'allow',
    reason: readEval.reason,
    approverActor: 'policy-firewall',
  });

  const refundArgs = {
    order_id: 'ord_9481',
    amount_cents: 12500,
    currency: 'USD',
    recipient_domain: 'trusted.io',
    reason: 'duplicate_settlement_charge',
  };
  const stepUpEval = evaluatePolicy({
    tool: 'refunds.create',
    arguments: refundArgs,
    agentId: 'refund-worker',
    token: workerToken,
    rootKey: secretHex,
    revoked: false,
    spendSnapshot: store.getSpendSnapshot(workerToken.identifier),
  });

  if (stepUpEval.blastRadius) {
    const consent = store.createConsentRequest({
      tokenId: stepUpEval.tokenId,
      tokenDigest: stepUpEval.tokenDigest,
      agentId: 'refund-worker',
      provenance: stepUpEval.provenance,
      toolName: 'refunds.create',
      arguments: refundArgs,
      caveats: workerToken.caveats,
      blastRadius: stepUpEval.blastRadius,
    });
    store.appendReceipt({
      tokenDigest: stepUpEval.tokenDigest,
      tokenId: stepUpEval.tokenId,
      agentId: 'refund-worker',
      provenance: stepUpEval.provenance,
      toolName: 'refunds.create',
      arguments: refundArgs,
      decision: 'step_up_consent',
      reason: stepUpEval.reason,
      approverActor: 'policy-firewall',
      consentId: consent.id,
    });
    bus.publish('consent.requested', {
      consentId: consent.id,
      tool: 'refunds.create',
      agentId: 'refund-worker',
    });
  }
}
