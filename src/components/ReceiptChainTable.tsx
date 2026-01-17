'use client';

import clsx from 'clsx';
import type { AuditReceipt, ReceiptChainVerification } from '../shared/types.ts';

export interface ReceiptChainTableProps {
  receipts: AuditReceipt[];
  verification: ReceiptChainVerification;
}

function decisionClass(decision: string): string {
  if (decision === 'allow' || decision === 'approve_once' || decision === 'approve_attenuated') {
    return 'ag-badge-emerald';
  }
  if (decision === 'step_up_consent') {
    return 'ag-badge-amber';
  }
  return 'ag-badge-crimson';
}

export function ReceiptChainTable({ receipts, verification }: ReceiptChainTableProps) {
  return (
    <div className="ag-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div className="ag-stat-label">Hash-Chained Invocation &amp; Consent Receipts</div>
          <div className="ag-mono" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
            Head Digest: {verification.headHash.slice(0, 20)}... ({verification.count} entries)
          </div>
        </div>
        <span className={clsx('ag-badge', verification.valid ? 'ag-badge-emerald' : 'ag-badge-crimson')}>
          {verification.valid
            ? 'CHAIN INTEGRITY VERIFIED'
            : `TAMPER DETECTED AT #${verification.brokenAtSequence ?? '?'}`}
        </span>
      </div>

      {verification.error ? (
        <div
          className="ag-mono"
          style={{
            padding: '10px 12px',
            borderRadius: 6,
            border: '1px solid rgba(239, 68, 68, 0.5)',
            background: 'rgba(239, 68, 68, 0.1)',
            color: '#fca5a5',
            fontSize: 12,
          }}
        >
          {verification.error}
        </div>
      ) : null}

      <div style={{ overflowX: 'auto' }}>
        <table className="ag-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Tool &amp; Agent</th>
              <th>Decision</th>
              <th>Approver</th>
              <th>Prev Hash</th>
              <th>Receipt Hash</th>
            </tr>
          </thead>
          <tbody>
            {receipts.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ color: 'var(--muted)', textAlign: 'center', padding: 24 }}>
                  No cryptographic receipts recorded yet
                </td>
              </tr>
            ) : (
              receipts.map((receipt) => (
                <tr key={receipt.id}>
                  <td className="ag-mono">{receipt.sequence}</td>
                  <td>
                    <div className="ag-mono" style={{ fontWeight: 600 }}>{receipt.toolName}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {receipt.provenance.join(' -> ')}
                    </div>
                  </td>
                  <td>
                    <span className={clsx('ag-badge', decisionClass(receipt.decision))}>
                      {receipt.decision}
                    </span>
                  </td>
                  <td className="ag-mono" style={{ fontSize: 12 }}>{receipt.approverActor}</td>
                  <td className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {receipt.prevReceiptHash.slice(0, 12)}...
                  </td>
                  <td className="ag-mono" style={{ fontSize: 11, color: '#7dd3fc' }}>
                    {receipt.receiptHash.slice(0, 12)}...
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
