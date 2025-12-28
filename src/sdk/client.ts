import { attenuateMacaroon, deserializeMacaroon, serializeMacaroon } from '../crypto/macaroon.ts';
import type {
  AuditReceipt,
  ConsentDecisionAction,
  ConsentRequestRecord,
  MacaroonToken,
  ReceiptChainVerification,
} from '../shared/types.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MintResponse {
  token: MacaroonToken;
  serializedToken: string;
  tokenId: string;
  tokenDigest: string;
  provenance: string[];
}

export interface InvokeResponse {
  status: 'executed' | 'step_up_required' | 'denied';
  decision: 'allow' | 'step_up_consent' | 'deny';
  code: string;
  reason?: string;
  consentId?: string;
  expiresAt?: number;
  result?: Record<string, unknown>;
  receipt?: AuditReceipt;
}

export class AgentGateClient {
  private baseUrl: string;
  private fetcher: FetchLike;

  constructor(baseUrl = 'http://127.0.0.1:4001', fetcher?: FetchLike) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetcher = fetcher ?? ((input, init) => fetch(input, init));
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok && res.status !== 202 && res.status !== 403) {
      throw new Error(String(data.error ?? `HTTP ${res.status} on ${path}`));
    }
    return data as T;
  }

  async mintToken(input: {
    rootActor: string;
    caveats?: string[];
    ttlSeconds?: number;
    location?: string;
  }): Promise<MintResponse> {
    return this.requestJson<MintResponse>('/api/v1/tokens/mint', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  attenuateLocally(
    parentToken: string | MacaroonToken,
    addedBy: string,
    caveats: string[],
  ): { token: MacaroonToken; serializedToken: string } {
    const parsed = deserializeMacaroon(parentToken);
    const attenuated = attenuateMacaroon(parsed, addedBy, caveats);
    return {
      token: attenuated,
      serializedToken: serializeMacaroon(attenuated),
    };
  }

  async revokeToken(tokenId: string, reason = 'agent_revoked'): Promise<void> {
    await this.requestJson('/api/v1/tokens/revoke', {
      method: 'POST',
      body: JSON.stringify({ tokenId, reason }),
    });
  }

  async invokeTool(input: {
    tool: string;
    arguments: Record<string, unknown>;
    agentId: string;
    capabilityToken: string | MacaroonToken;
    consentId?: string;
    consentNonce?: string;
  }): Promise<InvokeResponse> {
    return this.requestJson<InvokeResponse>('/api/v1/proxy/invoke', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getConsent(consentId: string): Promise<ConsentRequestRecord> {
    const res = await this.requestJson<{ consent: ConsentRequestRecord }>(
      `/api/v1/consents/${consentId}`,
    );
    return res.consent;
  }

  async decideConsent(
    consentId: string,
    input: {
      action: ConsentDecisionAction;
      approverActor: string;
      reason?: string;
      attenuatedCaveats?: string[];
    },
  ): Promise<{ consent: ConsentRequestRecord; receipt: AuditReceipt }> {
    return this.requestJson(`/api/v1/consents/${consentId}/decide`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async verifyReceipts(): Promise<{
    verification: ReceiptChainVerification;
    receiptCount: number;
  }> {
    return this.requestJson('/api/v1/receipts/verify');
  }
}
