'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { ConsentDecisionAction, ConsentRequestRecord } from '../shared/types.ts';
import { SpendBudgetMeter } from './SpendBudgetMeter.tsx';

export interface ConsentScreenCardProps {
  consent: ConsentRequestRecord;
  busy?: boolean;
  onDecide?: (
    consentId: string,
    action: ConsentDecisionAction,
    attenuatedCaveats?: string[],
  ) => void | Promise<void>;
}

function severityBadgeClass(severity: string): string {
  if (severity === 'critical') return 'ag-badge-crimson';
  if (severity === 'high') return 'ag-badge-amber';
  if (severity === 'medium') return 'ag-badge-sky';
  return 'ag-badge-emerald';
}

function statusBadgeClass(status: string): string {
  if (status === 'approved' || status === 'consumed') return 'ag-badge-emerald';
  if (status === 'denied' || status === 'expired') return 'ag-badge-crimson';
  return 'ag-badge-amber';
}

export function ConsentScreenCard({ consent, busy = false, onDecide }: ConsentScreenCardProps) {
  const [extraCaveat, setExtraCaveat] = useState('arg.amount_cents <= 15000');
  const { blastRadius } = consent;
  const isPending = consent.status === 'pending';

  return (
    <article className="ag-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={clsx('ag-badge', severityBadgeClass(blastRadius.severity))}>
              {`${blastRadius.severity.toUpperCase()} BLAST RADIUS`}
            </span>
            <span className="ag-badge ag-badge-sky">{blastRadius.category}</span>
            <span className={clsx('ag-badge', statusBadgeClass(consent.status))}>
              {consent.status.toUpperCase()}
            </span>
          </div>
          <h3 className="ag-mono" style={{ margin: '10px 0 4px', fontSize: 18 }}>
            {consent.toolName}
          </h3>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            Resource: <span className="ag-mono" style={{ color: 'var(--text)' }}>{blastRadius.affectedResource}</span>
            {' · '}Consent ID: <span className="ag-mono">{consent.id}</span>
          </div>
        </div>
        <div className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right' }}>
          <div>Agent: {consent.agentId}</div>
          <div>Args SHA-256: {consent.canonicalArgsHash.slice(0, 12)}...</div>
        </div>
      </div>

      <div>
        <div className="ag-stat-label" style={{ marginBottom: 6 }}>Delegation Provenance</div>
        <div className="ag-provenance">
          {consent.provenance.map((hop, idx) => (
            <span key={`${hop}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {idx > 0 ? <span style={{ color: 'var(--muted)' }}>&rarr;</span> : null}
              <span className="ag-hop">{hop}</span>
            </span>
          ))}
        </div>
      </div>

      <SpendBudgetMeter
        spendBeforeCents={blastRadius.spendBeforeCents}
        spendAfterCents={blastRadius.spendAfterCents}
        spendLimitCents={blastRadius.spendLimitCents}
      />

      {blastRadius.irreversibleEffects.length > 0 ? (
        <div>
          <div className="ag-stat-label" style={{ marginBottom: 6 }}>Irreversible Side Effects</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#fca5a5' }}>
            {blastRadius.irreversibleEffects.map((effect, idx) => (
              <li key={idx}>{effect}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {blastRadius.parameterDiffs.length > 0 ? (
        <div>
          <div className="ag-stat-label" style={{ marginBottom: 6 }}>Baseline Parameter Deviation</div>
          <table className="ag-table">
            <thead>
              <tr>
                <th>Parameter</th>
                <th>Baseline</th>
                <th>Actual</th>
                <th>Deviation</th>
              </tr>
            </thead>
            <tbody>
              {blastRadius.parameterDiffs.map((diff) => (
                <tr key={diff.field}>
                  <td className="ag-mono">{diff.field}</td>
                  <td className="ag-mono">{diff.baseline}</td>
                  <td className="ag-mono" style={{ color: '#fbbf24' }}>{diff.actual}</td>
                  <td className="ag-mono">{diff.deviation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div>
        <div className="ag-stat-label" style={{ marginBottom: 6 }}>Active Macaroon Caveats ({consent.caveats.length})</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {consent.caveats.map((cav) => (
            <span key={cav.id} className="ag-badge ag-badge-sky">
              {cav.predicate}
            </span>
          ))}
        </div>
      </div>

      <div>
        <div className="ag-stat-label" style={{ marginBottom: 6 }}>Dry-Run Execution Preview</div>
        <pre className="ag-pre">{JSON.stringify(blastRadius.dryRunPreview, null, 2)}</pre>
      </div>

      {isPending && onDecide ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              aria-label="Extra attenuation caveat"
              className="ag-input"
              style={{ flex: '1 1 240px' }}
              value={extraCaveat}
              onChange={(e) => setExtraCaveat(e.target.value)}
              placeholder="Optional extra caveat for Approve Attenuated"
            />
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={busy}
              className="ag-btn ag-btn-approve"
              onClick={() => onDecide(consent.id, 'approve_once')}
            >
              Approve Once
            </button>
            <button
              type="button"
              disabled={busy || extraCaveat.trim().length === 0}
              className="ag-btn ag-btn-attenuate"
              onClick={() => onDecide(consent.id, 'approve_attenuated', [extraCaveat.trim()])}
            >
              Approve Attenuated
            </button>
            <button
              type="button"
              disabled={busy}
              className="ag-btn ag-btn-deny"
              onClick={() => onDecide(consent.id, 'deny')}
            >
              Deny Call
            </button>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
          {consent.approverActor
            ? `Decided by ${consent.approverActor} (${consent.decisionAction ?? consent.status})`
            : `Status: ${consent.status}`}
        </div>
      )}
    </article>
  );
}
