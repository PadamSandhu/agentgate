import { AgentGateClient } from '../src/sdk/client.ts';
import { createAgentGateApp } from '../src/server/app.ts';
import { AgentGateStore } from '../src/server/store.ts';

async function runDemo(): Promise<void> {
  const store = await AgentGateStore.create(':memory:');
  const { app } = createAgentGateApp(store);

  const client = new AgentGateClient('http://agentgate.local', (url, init) => {
    const parsed = new URL(url);
    return Promise.resolve(app.request(parsed.pathname + parsed.search, init));
  });

  const minted = await client.mintToken({
    rootActor: 'user:alice.chen@northstar-pay.io',
    ttlSeconds: 3600,
    caveats: [
      'tools in [orders.get, refunds.create]',
      'session_spend_limit_cents <= 50000',
    ],
  });
  process.stdout.write(`1. Minted root Macaroon: ${minted.tokenId}\n`);

  const plannerDelegation = client.attenuateLocally(minted.token, 'planner-agent', [
    'tools in [orders.get, refunds.create]',
    'max_invocations <= 5',
  ]);
  const workerDelegation = client.attenuateLocally(
    plannerDelegation.token,
    'refund-worker',
    [
      'tools in [refunds.create]',
      'arg.currency == USD',
      'arg.amount_cents <= 15000',
      'arg.recipient_domain in [trusted.io]',
    ],
  );
  process.stdout.write(
    `2. Attenuated zero-server chain: ${workerDelegation.token.caveats.length} caveats\n`,
  );

  const readRes = await client.invokeTool({
    tool: 'orders.get',
    arguments: { order_id: 'ord_9481' },
    agentId: 'planner-agent',
    capabilityToken: plannerDelegation.serializedToken,
  });
  process.stdout.write(`3. Read tool orders.get -> ${readRes.status} (${readRes.code})\n`);

  const overCapRes = await client.invokeTool({
    tool: 'refunds.create',
    arguments: {
      order_id: 'ord_9481',
      amount_cents: 22000,
      currency: 'USD',
      recipient_domain: 'trusted.io',
    },
    agentId: 'refund-worker',
    capabilityToken: workerDelegation.serializedToken,
  });
  process.stdout.write(`4. Over-cap refund -> ${overCapRes.status} (${overCapRes.code})\n`);

  const stepUpRes = await client.invokeTool({
    tool: 'refunds.create',
    arguments: {
      order_id: 'ord_9481',
      amount_cents: 12500,
      currency: 'USD',
      recipient_domain: 'trusted.io',
    },
    agentId: 'refund-worker',
    capabilityToken: workerDelegation.serializedToken,
  });
  process.stdout.write(
    `5. Compliant refund -> ${stepUpRes.status} (consentId=${stepUpRes.consentId})\n`,
  );

  const decided = await client.decideConsent(stepUpRes.consentId!, {
    action: 'approve_once',
    approverActor: 'human:alice.chen@northstar-pay.io',
    reason: 'Verified duplicate charge on order ord_9481',
  });
  process.stdout.write(
    `6. Human approved once -> nonce=${decided.consent.approvalNonce}\n`,
  );

  const executed = await client.invokeTool({
    tool: 'refunds.create',
    arguments: {
      order_id: 'ord_9481',
      amount_cents: 12500,
      currency: 'USD',
      recipient_domain: 'trusted.io',
    },
    agentId: 'refund-worker',
    capabilityToken: workerDelegation.serializedToken,
    consentId: decided.consent.id,
    consentNonce: decided.consent.approvalNonce!,
  });
  process.stdout.write(`7. Executed with consent -> ${executed.status} (${executed.code})\n`);

  const replay = await client.invokeTool({
    tool: 'refunds.create',
    arguments: {
      order_id: 'ord_9481',
      amount_cents: 12500,
      currency: 'USD',
      recipient_domain: 'trusted.io',
    },
    agentId: 'refund-worker',
    capabilityToken: workerDelegation.serializedToken,
    consentId: decided.consent.id,
    consentNonce: decided.consent.approvalNonce!,
  });
  process.stdout.write(`8. Replay attempt -> ${replay.status} (${replay.code})\n`);

  const ledger = await client.verifyReceipts();
  process.stdout.write(
    `9. Receipt chain valid=${ledger.verification.valid}, count=${ledger.receiptCount}, head=${ledger.verification.headHash.slice(0, 16)}...\n`,
  );

  store.close();
}

runDemo().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
