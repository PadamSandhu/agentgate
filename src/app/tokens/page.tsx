'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CaveatChainVisualizer } from '../../components/CaveatChainVisualizer.tsx';
import { SpendBudgetMeter } from '../../components/SpendBudgetMeter.tsx';
import type { MacaroonToken, SpendSnapshot, TokenRecordSummary } from '../../shared/types.ts';

interface InspectedTokenState {
  token: MacaroonToken;
  signatureValid: boolean;
  chainHashes: string[];
  revoked: boolean;
  spendSnapshot: SpendSnapshot;
}

export default function TokensPage() {
  const [tokens, setTokens] = useState<TokenRecordSummary[]>([]);
  const [inspected, setInspected] = useState<InspectedTokenState | null>(null);
  const initialInspectedRef = useRef(false);
  const [rootActor, setRootActor] = useState('user:alice.chen@northstar-pay.io');
  const [caveatLines, setCaveatLines] = useState(
    'tools in [orders.get, refunds.create]\narg.amount_cents <= 15000\narg.currency == USD\nsession_spend_limit_cents <= 50000',
  );
  const [subagentName, setSubagentName] = useState('refund-worker');
  const [subagentCaveat, setSubagentCaveat] = useState('arg.recipient_domain in [trusted.io]');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const inspectSerialized = useCallback(async (serializedToken: string) => {
    const res = await fetch('/api/v1/tokens/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: serializedToken }),
    });
    if (res.ok) {
      initialInspectedRef.current = true;
      setInspected((await res.json()) as InspectedTokenState);
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/tokens');
      if (res.ok) {
        const data = (await res.json()) as { tokens: TokenRecordSummary[] };
        setTokens(data.tokens);
        if (data.tokens.length > 0 && !initialInspectedRef.current) {
          await inspectSerialized(data.tokens[0].serializedToken);
        }
      }
    } catch {
      setStatusMessage('Unable to reach AgentGate proxy API');
    }
  }, [inspectSerialized]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const handleMint = async () => {
    setStatusMessage(null);
    const caveats = caveatLines.split('\n').map((l) => l.trim()).filter(Boolean);
    const res = await fetch('/api/v1/tokens/mint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootActor, caveats, ttlSeconds: 86400 }),
    });
    const body = (await res.json()) as { serializedToken?: string; tokenId?: string; error?: string };
    if (!res.ok) return setStatusMessage(body.error ?? 'Failed to mint token');
    setStatusMessage(`Minted capability token ${body.tokenId}`);
    if (body.serializedToken) await inspectSerialized(body.serializedToken);
    await loadTokens();
  };

  const handleAttenuate = async () => {
    if (!inspected) return;
    setStatusMessage(null);
    const res = await fetch('/api/v1/tokens/attenuate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: inspected.token,
        addedBy: subagentName,
        caveats: subagentCaveat.split('\n').map((l) => l.trim()).filter(Boolean),
      }),
    });
    const body = (await res.json()) as { serializedToken?: string; error?: string };
    if (!res.ok) return setStatusMessage(body.error ?? 'Failed to attenuate token');
    if (body.serializedToken) {
      await inspectSerialized(body.serializedToken);
      setStatusMessage(`Appended caveat for ${subagentName} (zero-server HMAC chain extended)`);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    await fetch('/api/v1/tokens/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokenId, reason: 'console_revocation' }),
    });
    setStatusMessage(`Revoked capability token ${tokenId}`);
    await loadTokens();
    if (inspected?.token.identifier === tokenId) setInspected({ ...inspected, revoked: true });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div className="ag-header-row">
        <div>
          <h1 className="ag-h1">Capability Tokens &amp; Caveat Chains</h1>
          <p className="ag-subtitle">
            Mint root Macaroons, inspect HMAC-SHA256 caveat links, delegate narrower subagent tokens, or revoke compromised chains.
          </p>
        </div>
      </div>
      {statusMessage ? <div className="ag-card ag-mono" style={{ fontSize: 12, borderColor: 'var(--accent)' }}>{statusMessage}</div> : null}
      <div className="ag-grid ag-grid-2">
        <div className="ag-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ag-stat-label">Mint Root Capability Token</div>
          <label style={{ fontSize: 12, color: 'var(--muted)' }}>
            Root Actor
            <input className="ag-input" style={{ marginTop: 4 }} value={rootActor} onChange={(e) => setRootActor(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--muted)' }}>
            Initial Caveats (one per line)
            <textarea className="ag-textarea" rows={4} style={{ marginTop: 4 }} value={caveatLines} onChange={(e) => setCaveatLines(e.target.value)} />
          </label>
          <button type="button" className="ag-btn ag-btn-approve" onClick={() => void handleMint()}>Mint Root Macaroon</button>
          {inspected ? (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="ag-stat-label">Delegate Subagent Attenuation</div>
              <input className="ag-input" value={subagentName} onChange={(e) => setSubagentName(e.target.value)} placeholder="Subagent ID" />
              <input className="ag-input" value={subagentCaveat} onChange={(e) => setSubagentCaveat(e.target.value)} placeholder="Caveat predicate" />
              <button type="button" className="ag-btn ag-btn-attenuate" onClick={() => void handleAttenuate()}>Append Attenuated Caveat</button>
            </div>
          ) : null}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {inspected ? (
            <>
              <CaveatChainVisualizer
                tokenId={inspected.token.identifier}
                rootActor={inspected.token.rootActor}
                caveats={inspected.token.caveats}
                signature={inspected.token.signature}
                chainHashes={inspected.chainHashes}
                signatureValid={inspected.signatureValid}
                revoked={inspected.revoked}
              />
              <div className="ag-card">
                <SpendBudgetMeter
                  spendBeforeCents={inspected.spendSnapshot.cumulativeSpendCents}
                  spendAfterCents={inspected.spendSnapshot.cumulativeSpendCents}
                  spendLimitCents={inspected.spendSnapshot.spendLimitCents}
                />
              </div>
            </>
          ) : (
            <div className="ag-card" style={{ color: 'var(--muted)', fontSize: 13 }}>
              Select or mint a token to inspect its Macaroon HMAC chain.
            </div>
          )}
        </div>
      </div>
      <div className="ag-card" style={{ overflowX: 'auto' }}>
        <div className="ag-stat-label" style={{ marginBottom: 10 }}>Registered Capability Chains</div>
        <table className="ag-table">
          <thead>
            <tr><th>Token ID</th><th>Provenance</th><th>Caveats</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {tokens.map((tok) => (
              <tr key={tok.tokenId}>
                <td className="ag-mono">{tok.tokenId}</td>
                <td className="ag-mono" style={{ fontSize: 12 }}>{tok.provenance.join(' -> ')}</td>
                <td className="ag-mono">{tok.caveatCount}</td>
                <td>
                  <span className={tok.revoked ? 'ag-badge ag-badge-crimson' : 'ag-badge ag-badge-emerald'}>
                    {tok.revoked ? 'REVOKED' : 'ACTIVE'}
                  </span>
                </td>
                <td style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="ag-btn" onClick={() => void inspectSerialized(tok.serializedToken)}>Inspect</button>
                  {!tok.revoked ? (
                    <button type="button" className="ag-btn ag-btn-deny" onClick={() => void handleRevoke(tok.tokenId)}>Revoke</button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
