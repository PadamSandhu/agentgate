'use client';

import { useCallback, useEffect, useState } from 'react';
import { ConsentScreenCard } from '../../components/ConsentScreenCard.tsx';
import type { ConsentDecisionAction, ConsentRequestRecord } from '../../shared/types.ts';

export default function ConsentsPage() {
  const [consents, setConsents] = useState<ConsentRequestRecord[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadConsents = useCallback(async () => {
    try {
      const qs = filter === 'all' ? '' : `?status=${encodeURIComponent(filter)}`;
      const res = await fetch(`/api/v1/consents${qs}`);
      if (res.ok) {
        const data = (await res.json()) as { consents: ConsentRequestRecord[] };
        setConsents(data.consents);
      }
    } catch {
      setMessage('Unable to fetch consents from AgentGate proxy');
    }
  }, [filter]);

  useEffect(() => {
    void loadConsents();
    if (typeof EventSource === 'undefined') {
      return;
    }
    const source = new EventSource('/api/v1/events');
    const refresh = () => {
      void loadConsents();
    };
    source.addEventListener('consent.requested', refresh);
    source.addEventListener('consent.decided', refresh);
    return () => source.close();
  }, [loadConsents]);

  const handleDecide = async (
    consentId: string,
    action: ConsentDecisionAction,
    attenuatedCaveats?: string[],
  ) => {
    setBusyId(consentId);
    setMessage(null);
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
      const body = (await res.json()) as { error?: string; consent?: ConsentRequestRecord };
      if (!res.ok) {
        setMessage(body.error ?? 'Decision rejected');
      } else {
        const nonceInfo = body.consent?.approvalNonce
          ? ` | single-use nonce: ${body.consent.approvalNonce}`
          : '';
        setMessage(`Recorded ${action} for ${consentId}${nonceInfo}`);
      }
      await loadConsents();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="ag-header-row">
        <div>
          <h1 className="ag-h1">Step-Up Human Consent Queue</h1>
          <p className="ag-subtitle">
            Review delegation provenance, blast-radius diffs, and grant single-use or attenuated approvals.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['all', 'pending', 'approved', 'consumed', 'denied'].map((tab) => (
            <button
              key={tab}
              type="button"
              className="ag-btn"
              style={{
                borderColor: filter === tab ? 'var(--accent)' : 'var(--border)',
              }}
              onClick={() => setFilter(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {message ? (
        <div className="ag-card ag-mono" style={{ fontSize: 12, borderColor: 'var(--accent)' }}>
          {message}
        </div>
      ) : null}

      {consents.length === 0 ? (
        <div className="ag-card" style={{ color: 'var(--muted)', fontSize: 13 }}>
          No consent requests match filter "{filter}".
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {consents.map((consent) => (
            <ConsentScreenCard
              key={consent.id}
              consent={consent}
              busy={busyId === consent.id}
              onDecide={handleDecide}
            />
          ))}
        </div>
      )}
    </div>
  );
}
