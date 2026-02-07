'use client';

import { useCallback, useEffect, useState } from 'react';
import { ReceiptChainTable } from '../../components/ReceiptChainTable.tsx';
import type { AuditReceipt, ReceiptChainVerification } from '../../shared/types.ts';

export default function ReceiptsPage() {
  const [receipts, setReceipts] = useState<AuditReceipt[]>([]);
  const [verification, setVerification] = useState<ReceiptChainVerification>({
    valid: true,
    count: 0,
    headHash: '0'.repeat(64),
    brokenAtSequence: null,
    error: null,
  });
  const [lastVerifiedAt, setLastVerifiedAt] = useState<string | null>(null);

  const loadReceipts = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/receipts');
      if (res.ok) {
        const data = (await res.json()) as {
          receipts: AuditReceipt[];
          verification: ReceiptChainVerification;
        };
        setReceipts(data.receipts);
        setVerification(data.verification);
        setLastVerifiedAt(new Date().toISOString());
      }
    } catch {
      setLastVerifiedAt('proxy unavailable');
    }
  }, []);

  useEffect(() => {
    void loadReceipts();
  }, [loadReceipts]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="ag-header-row">
        <div>
          <h1 className="ag-h1">Cryptographic Audit Receipts</h1>
          <p className="ag-subtitle">
            Every policy decision and human consent action is bound into an append-only SHA-256 hash chain.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {lastVerifiedAt ? (
            <span className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
              Verified: {lastVerifiedAt}
            </span>
          ) : null}
          <button type="button" className="ag-btn ag-btn-approve" onClick={() => void loadReceipts()}>
            Re-Verify Hash Chain
          </button>
        </div>
      </div>

      <ReceiptChainTable receipts={receipts} verification={verification} />
    </div>
  );
}
