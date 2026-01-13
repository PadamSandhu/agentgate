'use client';

import clsx from 'clsx';

export interface SpendBudgetMeterProps {
  spendBeforeCents: number;
  spendAfterCents: number;
  spendLimitCents: number | null;
}

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function SpendBudgetMeter({
  spendBeforeCents,
  spendAfterCents,
  spendLimitCents,
}: SpendBudgetMeterProps) {
  const cap = spendLimitCents && spendLimitCents > 0 ? spendLimitCents : Math.max(spendAfterCents, 10000);
  const beforePct = Math.min(100, Math.round((spendBeforeCents / cap) * 100));
  const afterPct = Math.min(100, Math.round((spendAfterCents / cap) * 100));
  const nearCap = spendLimitCents !== null && afterPct >= 80;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
        <span style={{ color: 'var(--muted)' }}>
          Session Spend: <strong className="ag-mono" style={{ color: 'var(--text)' }}>{fmtUsd(spendBeforeCents)}</strong>{' '}
          &rarr;{' '}
          <strong className="ag-mono" style={{ color: nearCap ? '#fbbf24' : '#34d399' }}>
            {fmtUsd(spendAfterCents)}
          </strong>
        </span>
        <span className={clsx('ag-badge', nearCap ? 'ag-badge-amber' : 'ag-badge-sky')}>
          {spendLimitCents !== null ? `Cap ${fmtUsd(spendLimitCents)} (${afterPct}%)` : 'Uncapped'}
        </span>
      </div>
      <div className="ag-meter-track" role="progressbar" aria-valuenow={afterPct} aria-valuemin={0} aria-valuemax={100}>
        <div className="ag-meter-fill-after" style={{ width: `${afterPct}%` }} />
        <div className="ag-meter-fill-before" style={{ width: `${beforePct}%` }} />
      </div>
    </div>
  );
}
