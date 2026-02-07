'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ConsentScreenCard } from '../components/ConsentScreenCard.tsx';
import { ReceiptChainTable } from '../components/ReceiptChainTable.tsx';
import type {
  AuditReceipt,
  ConsentDecisionAction,
  ConsentRequestRecord,
  ReceiptChainVerification,
} from '../shared/types.ts';

interface HealthSnapshot {
  status: string;
  receiptCount: number;
  chainValid: boolean;
  pendingConsents: number;
}

export default function OverviewPage() {
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [consents, setConsents] = useState<ConsentRequestRecord[]>([]);
  const [receipts, setReceipts] = useState<AuditReceipt[]>([]);
  const [verification, setVerification] = useState<ReceiptChainVerification>({
    valid: true,
    count: 0,
    headHash: '0'.repeat(64),
    brokenAtSequence: null,
    error: null,
  });
  const [sseConnected, setSseConnected] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const [healthRes, consentsRes, receiptsRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/v1/consents'),
        fetch('/api/v1/receipts'),
      ]);
      if (healthRes.ok) {
        setHealth((await healthRes.json()) as HealthSnapshot);
      }
      if (consentsRes.ok) {
        const data = (await consentsRes.json()) as { consents: ConsentRequestRecord[] };
        setConsents(data.consents);
      }
      if (receiptsRes.ok) {
        const data = (await receiptsRes.json()) as {
          receipts: AuditReceipt[];
          verification: ReceiptChainVerification;
        };
        setReceipts(data.receipts);
        setVerification(data.verification);
      }
    } catch {
      setFeedback('Waiting for AgentGate Hono API on /api/health');
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    if (typeof EventSource === 'undefined') {
      return;
    }
    const source = new EventSource('/api/v1/events');
    source.addEventListener('connected', () => setSseConnected(true));
    const refresh = () => {
      void loadSnapshot();
    };
    source.addEventListener('consent.requested', refresh);
    source.addEventListener('consent.decided', refresh);
    source.addEventListener('invocation.allowed', refresh);
    source.addEventListener('invocation.denied', refresh);
    source.onerror = () => setSseConnected(false);
    return () => source.close();
  }, [loadSnapshot]);

  const handleDecide = async (
    consentId: string,
    action: ConsentDecisionAction,
    attenuatedCaveats?: string[],
  ) => {
    setBusyId(consentId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/consents/${consentId}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          approverActor: 'human:alice.chen@northstar-pay.io',
          attenuatedCaveats,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        setFeedback(err.error ?? 'Failed to submit decision');
      } else {
        setFeedback(`Decision "${action}" recorded for ${consentId}`);
      }
      await loadSnapshot();
    } finally {
      setBusyId(null);
    }
  };

  const pending = consents.filter((c) => c.status === 'pending');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div className="ag-header-row">
        <div>
          <h1 className="ag-h1">Capability Firewall &amp; Consent Console</h1>
          <p className="ag-subtitle">
            Cryptographic Macaroon enforcement, blast-radius analysis, and single-use human step-up approvals.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={sseConnected ? 'ag-badge ag-badge-emerald' : 'ag-badge ag-badge-amber'}>
            {sseConnected ? 'SSE STREAM LIVE' : 'SSE STANDBY'}
          </span>
          <button type="button" className="ag-btn" onClick={() => void loadSnapshot()}>
            Refresh
          </button>
        </div>
      </div>

      {feedback ? (
        <div className="ag-card ag-mono" style={{ fontSize: 12, borderColor: 'var(--accent)' }}>
          {feedback}
        </div>
      ) : null}

      <section className="ag-grid ag-grid-4">
        <div className="ag-card">
          <div className="ag-stat-label">Pending Step-Ups</div>
          <div className="ag-stat-value" style={{ color: pending.length > 0 ? '#fbbf24' : '#34d399' }}>
            {health?.pendingConsents ?? pending.length}
          </div>
        </div>
        <div className="ag-card">
          <div className="ag-stat-label">Total Consents</div>
          <div className="ag-stat-value">{consents.length}</div>
        </div>
        <div className="ag-card">
          <div className="ag-stat-label">Audit Receipts</div>
          <div className="ag-stat-value">{health?.receiptCount ?? receipts.length}</div>
        </div>
        <div className="ag-card">
          <div className="ag-stat-label">Ledger Integrity</div>
          <div
            className="ag-stat-value"
            style={{ fontSize: 18, color: verification.valid ? '#34d399' : '#f87171', marginTop: 12 }}
          >
            {verification.valid ? 'VERIFIED SHA-256' : 'BROKEN CHAIN'}
          </div>
        </div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Active Step-Up Consent Queue</h2>
          <Link href="/consents" className="ag-nav-link">
            Open Full Queue &rarr;
          </Link>
        </div>
        {pending.length === 0 ? (
          <div className="ag-card" style={{ color: 'var(--muted)', fontSize: 13 }}>
            No pending step-up consents. Run <span className="ag-mono">npm run demo</span> or invoke a mutating tool in{' '}
            <Link href="/tokens" style={{ color: 'var(--accent)' }}>Capability Tokens</Link>.
          </div>
        ) : (
          pending.slice(0, 2).map((consent) => (
            <ConsentScreenCard
              key={consent.id}
              consent={consent}
              busy={busyId === consent.id}
              onDecide={handleDecide}
            />
          ))
        )}
      </section>

      <ReceiptChainTable receipts={receipts.slice(-8)} verification={verification} />
    </div>
  );
}
