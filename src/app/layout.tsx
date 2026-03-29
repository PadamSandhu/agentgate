import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AgentGate | Capability Firewall & Step-Up Consent Console',
  description:
    'Cryptographic Macaroon capability-token proxy, tool-call policy firewall, and human consent console for AI agents.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="ag-shell">
          <header className="ag-topbar">
            <div className="ag-topbar-inner">
              <Link href="/" className="ag-brand">
                <div>
                  <div className="ag-brand-title">
                    <span className="ag-brand-prompt">proxy://</span>AgentGate
                  </div>
                  <div className="ag-brand-sub">Macaroon Capability Proxy &amp; Consent Firewall</div>
                </div>
              </Link>
              <nav className="ag-nav" aria-label="Console Navigation">
                <Link href="/" className="ag-nav-link">
                  Overview
                </Link>
                <Link href="/consents" className="ag-nav-link">
                  Step-Up Consents
                </Link>
                <Link href="/tokens" className="ag-nav-link">
                  Capability Tokens
                </Link>
                <Link href="/receipts" className="ag-nav-link">
                  Audit Receipts
                </Link>
              </nav>
            </div>
          </header>
          <main className="ag-main">{children}</main>
        </div>
      </body>
    </html>
  );
}
