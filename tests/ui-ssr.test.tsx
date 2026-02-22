import ReactDOMServer from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ConsentsPage from '../src/app/consents/page.tsx';
import OverviewPage from '../src/app/page.tsx';
import ReceiptsPage from '../src/app/receipts/page.tsx';
import TokensPage from '../src/app/tokens/page.tsx';
import { CaveatChainVisualizer } from '../src/components/CaveatChainVisualizer.tsx';
import { ConsentScreenCard } from '../src/components/ConsentScreenCard.tsx';
import { ReceiptChainTable } from '../src/components/ReceiptChainTable.tsx';
import { SpendBudgetMeter } from '../src/components/SpendBudgetMeter.tsx';
import { attenuateMacaroon, mintMacaroon } from '../src/crypto/macaroon.ts';
import { createReceipt, GENESIS_RECEIPT_HASH, verifyReceiptChain } from '../src/crypto/receipts.ts';
import type { ConsentRequestRecord } from '../src/shared/types.ts';

describe('React 19 SSR component & Next.js page rendering', () => {
  it('renders ConsentScreenCard with delegation provenance, caveats, and blast-radius diff', () => {
    const consent: ConsentRequestRecord = {
      id: 'cns_ssr_001',
      tokenId: 'tok_ssr_001',
      tokenDigest: 'a'.repeat(64),
      agentId: 'refund-worker',
      provenance: ['user:alice.chen@northstar-pay.io', 'planner-agent', 'refund-worker'],
      toolName: 'refunds.create',
      arguments: { order_id: 'ord_9481', amount_cents: 12500, currency: 'USD' },
      canonicalArgsHash: 'b'.repeat(64),
      caveats: [
        {
          id: 'cav_1',
          predicate: 'arg.amount_cents <= 15000',
          addedBy: 'refund-worker',
          addedAt: 1700000000000,
        },
      ],
      blastRadius: {
        severity: 'high',
        category: 'financial_mutation',
        affectedResource: 'order:ord_9481',
        irreversibleEffects: ['Debits merchant settlement balance by $125.00 USD'],
        spendBeforeCents: 10000,
        spendAfterCents: 22500,
        spendLimitCents: 50000,
        parameterDiffs: [
          {
            field: 'amount_cents',
            baseline: '<= $50.00',
            actual: '$125.00',
            deviation: '+150% above p95 baseline',
          },
        ],
        dryRunPreview: {
          method: 'POST',
          target: 'mcp://tools/refunds.create',
          payload: { order_id: 'ord_9481', amount_cents: 12500 },
          reversible: false,
        },
      },
      status: 'pending',
      decisionAction: null,
      approverActor: null,
      decisionReason: null,
      attenuatedCaveats: [],
      approvalNonce: null,
      createdAt: 1700000000000,
      expiresAt: 1700000300000,
      decidedAt: null,
      consumedAt: null,
    };

    const html = ReactDOMServer.renderToString(
      <ConsentScreenCard consent={consent} onDecide={() => undefined} />,
    );

    expect(html).toContain('refunds.create');
    expect(html).toContain('HIGH BLAST RADIUS');
    expect(html).toContain('planner-agent');
    expect(html).toContain('refund-worker');
    expect(html).toContain('arg.amount_cents &lt;= 15000');
    expect(html).toContain('Approve Once');
    expect(html).toContain('Approve Attenuated');
    expect(html).toContain('Deny Call');
  });

  it('renders CaveatChainVisualizer and SpendBudgetMeter accurately', () => {
    const root = mintMacaroon({
      rootKey: 'f'.repeat(64),
      keyId: 'rk_primary_v1',
      rootActor: 'user:alice.chen@northstar-pay.io',
      predicates: ['tools in [orders.get, refunds.create]'],
    });
    const child = attenuateMacaroon(root, 'refund-worker', ['arg.amount_cents <= 15000']);

    const chainHtml = ReactDOMServer.renderToString(
      <CaveatChainVisualizer
        tokenId={child.identifier}
        rootActor={child.rootActor}
        caveats={child.caveats}
        signature={child.signature}
        signatureValid
      />,
    );
    expect(chainHtml).toContain('HMAC VALID');
    expect(chainHtml).toContain('refund-worker');
    expect(chainHtml).toContain('tools in [orders.get, refunds.create]');

    const meterHtml = ReactDOMServer.renderToString(
      <SpendBudgetMeter
        spendBeforeCents={15000}
        spendAfterCents={42000}
        spendLimitCents={50000}
      />,
    );
    expect(meterHtml).toContain('$150.00');
    expect(meterHtml).toContain('$420.00');
    expect(meterHtml).toContain('Cap $500.00 (84%)');
  });

  it('renders ReceiptChainTable for verified and tampered chains', () => {
    const receipt = createReceipt({
      sequence: 1,
      tokenDigest: 'c'.repeat(64),
      tokenId: 'tok_ssr_002',
      agentId: 'refund-worker',
      provenance: ['user:alice.chen@northstar-pay.io', 'refund-worker'],
      toolName: 'orders.get',
      arguments: { order_id: 'ord_9481' },
      decision: 'allow',
      reason: 'Read-only policy allow',
      approverActor: 'policy-firewall',
      prevReceiptHash: GENESIS_RECEIPT_HASH,
    });
    const verification = verifyReceiptChain([receipt]);
    const okHtml = ReactDOMServer.renderToString(
      <ReceiptChainTable receipts={[receipt]} verification={verification} />,
    );
    expect(okHtml).toContain('CHAIN INTEGRITY VERIFIED');
    expect(okHtml).toContain('orders.get');

    const badVerification = verifyReceiptChain([{ ...receipt, decision: 'deny' }]);
    const badHtml = ReactDOMServer.renderToString(
      <ReceiptChainTable receipts={[receipt]} verification={badVerification} />,
    );
    expect(badHtml).toContain('TAMPER DETECTED AT #1');
  });

  it('renders all four Next.js App Router pages via SSR without runtime errors', () => {
    const overviewHtml = ReactDOMServer.renderToString(<OverviewPage />);
    const consentsHtml = ReactDOMServer.renderToString(<ConsentsPage />);
    const tokensHtml = ReactDOMServer.renderToString(<TokensPage />);
    const receiptsHtml = ReactDOMServer.renderToString(<ReceiptsPage />);

    expect(overviewHtml).toContain('Capability Firewall');
    expect(consentsHtml).toContain('Step-Up Human Consent Queue');
    expect(tokensHtml).toContain('Capability Tokens');
    expect(receiptsHtml).toContain('Cryptographic Audit Receipts');
  });
});
