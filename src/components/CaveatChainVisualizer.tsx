'use client';

import clsx from 'clsx';
import type { MacaroonCaveat } from '../shared/types.ts';

export interface CaveatChainVisualizerProps {
  tokenId: string;
  rootActor: string;
  caveats: MacaroonCaveat[];
  signature: string;
  chainHashes?: string[];
  signatureValid?: boolean;
  revoked?: boolean;
}

function shortHex(hex: string): string {
  return hex.length > 16 ? `${hex.slice(0, 10)}...${hex.slice(-6)}` : hex;
}

export function CaveatChainVisualizer({
  tokenId,
  rootActor,
  caveats,
  signature,
  chainHashes = [],
  signatureValid = true,
  revoked = false,
}: CaveatChainVisualizerProps) {
  return (
    <div className="ag-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="ag-stat-label">Macaroon HMAC-SHA256 Chain</div>
          <div className="ag-mono" style={{ fontSize: 13, marginTop: 2 }}>{tokenId}</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <span className={clsx('ag-badge', signatureValid ? 'ag-badge-emerald' : 'ag-badge-crimson')}>
            {signatureValid ? 'HMAC VALID' : 'SIGNATURE TAMPERED'}
          </span>
          {revoked ? <span className="ag-badge ag-badge-crimson">REVOKED</span> : null}
        </div>
      </div>

      <div
        style={{
          padding: '10px 12px',
          borderRadius: 8,
          background: 'var(--bg)',
          border: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div>
          <span className="ag-badge ag-badge-sky">ROOT</span>{' '}
          <span className="ag-mono" style={{ fontSize: 12, marginLeft: 6 }}>{rootActor}</span>
        </div>
        <span className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {chainHashes[0] ? `sig_0=${shortHex(chainHashes[0])}` : 'HMAC(rootKey, id)'}
        </span>
      </div>

      {caveats.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--muted)', paddingLeft: 8 }}>
          No caveats attached (unrestricted root capability)
        </div>
      ) : (
        caveats.map((cav, idx) => {
          const linkHash = chainHashes[idx + 1];
          return (
            <div
              key={cav.id}
              style={{
                marginLeft: Math.min(idx * 10, 40),
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--surface-elevated)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="ag-mono" style={{ fontSize: 12, color: '#7dd3fc' }}>
                  #{idx + 1} {cav.predicate}
                </span>
                <span className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                  addedBy: {cav.addedBy}
                </span>
              </div>
              <div className="ag-mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                {linkHash
                  ? `sig_${idx + 1} = HMAC(sig_${idx}, caveat) -> ${shortHex(linkHash)}`
                  : `HMAC(sig_${idx}, caveat_${idx + 1})`}
              </div>
            </div>
          );
        })
      )}

      <div
        style={{
          padding: '8px 12px',
          borderRadius: 8,
          background: 'var(--bg)',
          border: '1px dashed var(--border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 12,
        }}
      >
        <span style={{ color: 'var(--muted)' }}>Final Macaroon Tag</span>
        <span className="ag-mono" style={{ color: signatureValid ? '#34d399' : '#f87171' }}>
          {shortHex(signature)}
        </span>
      </div>
    </div>
  );
}
