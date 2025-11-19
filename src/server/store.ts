import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import { computeTokenDigest, extractProvenance, serializeMacaroon } from '../crypto/macaroon.ts';
import { createReceipt, GENESIS_RECEIPT_HASH } from '../crypto/receipts.ts';
import { canonicalStringify, randomId, sha256Hex } from '../shared/canonical.ts';
import type {
  AuditReceipt,
  BlastRadiusSummary,
  ConsentDecisionAction,
  ConsentRequestRecord,
  ConsentStatus,
  MacaroonCaveat,
  MacaroonToken,
  ReceiptDecision,
  SpendSnapshot,
  TokenRecordSummary,
} from '../shared/types.ts';
import { SCHEMA_SQL } from './schema.ts';

export class AgentGateStore {
  private db: Database;
  private dbPath: string | null;

  private constructor(db: Database, dbPath: string | null) {
    this.db = db;
    this.dbPath = dbPath;
  }

  static async create(dbPath?: string | null): Promise<AgentGateStore> {
    const resolvedPath = dbPath && dbPath !== ':memory:' ? dbPath : null;
    const wasmDir = path.join(process.cwd(), 'node_modules', 'sql.js', 'dist');
    const SQL = await initSqlJs({ locateFile: (file: string) => path.join(wasmDir, file) });
    const bytes = resolvedPath && fs.existsSync(resolvedPath) ? fs.readFileSync(resolvedPath) : null;
    const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    db.run(SCHEMA_SQL);
    const store = new AgentGateStore(db, resolvedPath);
    store.ensureDefaultRootKey();
    return store;
  }

  private persist(): void {
    if (!this.dbPath) return;
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.dbPath, Buffer.from(this.db.export()));
  }

  private queryAll(sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows: Record<string, SqlValue>[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  private queryOne(sql: string, params: SqlValue[] = []): Record<string, SqlValue> | null {
    const rows = this.queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  getDatabase(): Database {
    return this.db;
  }

  close(): void {
    this.db.close();
  }

  ensureDefaultRootKey(): { keyId: string; secretHex: string } {
    const existing = this.queryOne('SELECT key_id, secret_hex FROM root_keys ORDER BY created_at ASC LIMIT 1');
    if (existing) {
      return { keyId: String(existing.key_id), secretHex: String(existing.secret_hex) };
    }
    const keyId = 'rk_primary_v1';
    const secretHex = process.env.AGENTGATE_ROOT_KEY ?? crypto.randomBytes(32).toString('hex');
    this.db.run('INSERT INTO root_keys (key_id, secret_hex, created_at) VALUES (?, ?, ?)', [keyId, secretHex, Date.now()]);
    this.persist();
    return { keyId, secretHex };
  }

  getRootKey(keyId: string): string | null {
    const row = this.queryOne('SELECT secret_hex FROM root_keys WHERE key_id = ?', [keyId]);
    return row ? String(row.secret_hex) : null;
  }

  saveTokenRecord(token: MacaroonToken): TokenRecordSummary {
    const now = Date.now();
    const tokenDigest = computeTokenDigest(token);
    const provenance = extractProvenance(token);
    const serialized = serializeMacaroon(token);
    this.db.run(
      `INSERT OR REPLACE INTO tokens (token_id, key_id, root_actor, location, token_digest, caveat_count, provenance_json, serialized_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [token.identifier, token.keyId, token.rootActor, token.location, tokenDigest, token.caveats.length, JSON.stringify(provenance), serialized, now],
    );
    this.db.run(
      'INSERT OR IGNORE INTO spend_counters (token_id, invocation_count, cumulative_spend_cents, last_updated_at) VALUES (?, 0, 0, ?)',
      [token.identifier, now],
    );
    this.persist();
    return {
      tokenId: token.identifier,
      keyId: token.keyId,
      rootActor: token.rootActor,
      location: token.location,
      tokenDigest,
      caveatCount: token.caveats.length,
      provenance,
      revoked: this.isTokenRevoked(token.identifier),
      revokedAt: null,
      revokeReason: null,
      createdAt: now,
      serializedToken: serialized,
    };
  }

  listTokens(): TokenRecordSummary[] {
    return this.queryAll(
      'SELECT t.*, r.revoked_at, r.reason AS revoke_reason FROM tokens t LEFT JOIN revocations r ON t.token_id = r.token_id ORDER BY t.created_at DESC',
    ).map((row) => ({
      tokenId: String(row.token_id),
      keyId: String(row.key_id),
      rootActor: String(row.root_actor),
      location: String(row.location),
      tokenDigest: String(row.token_digest),
      caveatCount: Number(row.caveat_count),
      provenance: JSON.parse(String(row.provenance_json)) as string[],
      revoked: row.revoked_at !== null,
      revokedAt: row.revoked_at !== null ? Number(row.revoked_at) : null,
      revokeReason: row.revoke_reason !== null ? String(row.revoke_reason) : null,
      createdAt: Number(row.created_at),
      serializedToken: String(row.serialized_token),
    }));
  }

  revokeToken(tokenId: string, reason: string, tokenDigest?: string): { revokedAt: number } {
    const revokedAt = Date.now();
    this.db.run('INSERT OR REPLACE INTO revocations (token_id, token_digest, reason, revoked_at) VALUES (?, ?, ?, ?)', [
      tokenId,
      tokenDigest ?? null,
      reason,
      revokedAt,
    ]);
    this.persist();
    return { revokedAt };
  }

  isTokenRevoked(tokenId: string): boolean {
    return this.queryOne('SELECT token_id FROM revocations WHERE token_id = ?', [tokenId]) !== null;
  }

  getSpendSnapshot(tokenId: string): SpendSnapshot {
    const row = this.queryOne('SELECT invocation_count, cumulative_spend_cents, last_updated_at FROM spend_counters WHERE token_id = ?', [tokenId]);
    return {
      tokenId,
      invocationCount: row ? Number(row.invocation_count) : 0,
      cumulativeSpendCents: row ? Number(row.cumulative_spend_cents) : 0,
      spendLimitCents: null,
      maxInvocations: null,
      lastUpdatedAt: row ? Number(row.last_updated_at) : Date.now(),
    };
  }

  recordUsage(tokenId: string, agentId: string, spendDeltaCents: number): SpendSnapshot {
    const now = Date.now();
    this.db.run(
      `INSERT INTO spend_counters (token_id, invocation_count, cumulative_spend_cents, last_updated_at) VALUES (?, 1, ?, ?)
       ON CONFLICT(token_id) DO UPDATE SET invocation_count = invocation_count + 1, cumulative_spend_cents = cumulative_spend_cents + excluded.cumulative_spend_cents, last_updated_at = excluded.last_updated_at`,
      [tokenId, spendDeltaCents, now],
    );
    this.db.run('INSERT INTO rate_window (token_id, agent_id, ts_ms) VALUES (?, ?, ?)', [tokenId, agentId, now]);
    this.persist();
    return this.getSpendSnapshot(tokenId);
  }

  getRecentRateCount(tokenId: string, windowMs = 60000): number {
    const row = this.queryOne('SELECT COUNT(*) AS cnt FROM rate_window WHERE token_id = ? AND ts_ms >= ?', [tokenId, Date.now() - windowMs]);
    return row ? Number(row.cnt) : 0;
  }

  createConsentRequest(params: {
    tokenId: string;
    tokenDigest: string;
    agentId: string;
    provenance: string[];
    toolName: string;
    arguments: Record<string, unknown>;
    caveats: MacaroonCaveat[];
    blastRadius: BlastRadiusSummary;
    ttlSeconds?: number;
  }): ConsentRequestRecord {
    const now = Date.now();
    const id = randomId('cns', 10);
    const canonicalArgsHash = sha256Hex(canonicalStringify(params.arguments));
    const expiresAt = now + (params.ttlSeconds ?? 300) * 1000;
    this.db.run(
      `INSERT INTO consents (id, token_id, token_digest, agent_id, provenance_json, tool_name, arguments_json, canonical_args_hash, caveats_json, blast_radius_json, status, attenuated_caveats_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '[]', ?, ?)`,
      [
        id,
        params.tokenId,
        params.tokenDigest,
        params.agentId,
        JSON.stringify(params.provenance),
        params.toolName,
        canonicalStringify(params.arguments),
        canonicalArgsHash,
        JSON.stringify(params.caveats),
        JSON.stringify(params.blastRadius),
        now,
        expiresAt,
      ],
    );
    this.persist();
    return this.getConsent(id)!;
  }

  private mapConsentRow(row: Record<string, SqlValue>): ConsentRequestRecord {
    const rawStatus = String(row.status) as ConsentStatus;
    const expiresAt = Number(row.expires_at);
    return {
      id: String(row.id),
      tokenId: String(row.token_id),
      tokenDigest: String(row.token_digest),
      agentId: String(row.agent_id),
      provenance: JSON.parse(String(row.provenance_json)) as string[],
      toolName: String(row.tool_name),
      arguments: JSON.parse(String(row.arguments_json)) as Record<string, unknown>,
      canonicalArgsHash: String(row.canonical_args_hash),
      caveats: JSON.parse(String(row.caveats_json)) as MacaroonCaveat[],
      blastRadius: JSON.parse(String(row.blast_radius_json)) as BlastRadiusSummary,
      status: rawStatus === 'pending' && Date.now() > expiresAt ? 'expired' : rawStatus,
      decisionAction: row.decision_action ? (String(row.decision_action) as ConsentDecisionAction) : null,
      approverActor: row.approver_actor ? String(row.approver_actor) : null,
      decisionReason: row.decision_reason ? String(row.decision_reason) : null,
      attenuatedCaveats: JSON.parse(String(row.attenuated_caveats_json)) as string[],
      approvalNonce: row.approval_nonce ? String(row.approval_nonce) : null,
      createdAt: Number(row.created_at),
      expiresAt,
      decidedAt: row.decided_at !== null ? Number(row.decided_at) : null,
      consumedAt: row.consumed_at !== null ? Number(row.consumed_at) : null,
    };
  }

  getConsent(id: string): ConsentRequestRecord | null {
    const row = this.queryOne('SELECT * FROM consents WHERE id = ?', [id]);
    return row ? this.mapConsentRow(row) : null;
  }

  listConsents(statusFilter?: string): ConsentRequestRecord[] {
    const rows = statusFilter
      ? this.queryAll('SELECT * FROM consents WHERE status = ? ORDER BY created_at DESC', [statusFilter])
      : this.queryAll('SELECT * FROM consents ORDER BY created_at DESC');
    return rows.map((r) => this.mapConsentRow(r));
  }

  decideConsent(params: {
    id: string;
    action: ConsentDecisionAction;
    approverActor: string;
    reason?: string;
    attenuatedCaveats?: string[];
  }): { ok: boolean; statusCode: number; error?: string; consent?: ConsentRequestRecord } {
    const existing = this.getConsent(params.id);
    if (!existing) return { ok: false, statusCode: 404, error: 'Consent request not found' };
    const now = Date.now();
    if (now > existing.expiresAt && existing.status === 'pending') {
      this.db.run("UPDATE consents SET status = 'expired' WHERE id = ? AND status = 'pending'", [params.id]);
      this.persist();
      return { ok: false, statusCode: 410, error: 'Consent request has expired' };
    }
    if (existing.status !== 'pending') {
      return { ok: false, statusCode: 409, error: `Consent request is already ${existing.status}` };
    }
    const nextStatus: ConsentStatus = params.action === 'deny' ? 'denied' : 'approved';
    const approvalNonce = params.action === 'deny' ? null : randomId('nce', 12);
    this.db.run(
      `UPDATE consents SET status = ?, decision_action = ?, approver_actor = ?, decision_reason = ?, attenuated_caveats_json = ?, approval_nonce = ?, decided_at = ? WHERE id = ? AND status = 'pending'`,
      [nextStatus, params.action, params.approverActor, params.reason ?? null, JSON.stringify(params.attenuatedCaveats ?? []), approvalNonce, now, params.id],
    );
    if (this.db.getRowsModified() !== 1) {
      return { ok: false, statusCode: 409, error: 'Concurrent consent decision conflict' };
    }
    this.persist();
    return { ok: true, statusCode: 200, consent: this.getConsent(params.id)! };
  }

  consumeApprovedConsent(params: {
    consentId: string;
    consentNonce?: string;
    tokenDigest: string;
    toolName: string;
    canonicalArgsHash: string;
  }): { ok: boolean; code: string; reason: string; consent?: ConsentRequestRecord } {
    const existing = this.getConsent(params.consentId);
    if (!existing) return { ok: false, code: 'CONSENT_NOT_FOUND', reason: 'Consent request does not exist' };
    if (existing.status === 'consumed' || existing.consumedAt !== null) {
      return { ok: false, code: 'CONSENT_REPLAY_DETECTED', reason: `Consent "${params.consentId}" has already been consumed` };
    }
    if (existing.status === 'denied') {
      return { ok: false, code: 'CONSENT_DENIED', reason: 'Consent request was denied by human approver' };
    }
    if (existing.status === 'expired' || Date.now() > existing.expiresAt) {
      return { ok: false, code: 'CONSENT_EXPIRED', reason: 'Consent approval has expired' };
    }
    if (existing.status !== 'approved') {
      return { ok: false, code: 'CONSENT_NOT_APPROVED', reason: `Consent is in state "${existing.status}"` };
    }
    if (existing.tokenDigest !== params.tokenDigest) {
      return { ok: false, code: 'CONSENT_TOKEN_MISMATCH', reason: 'Capability token does not match the token bound to this consent' };
    }
    if (existing.toolName !== params.toolName) {
      return { ok: false, code: 'CONSENT_TOOL_MISMATCH', reason: `Consent bound to tool "${existing.toolName}", not "${params.toolName}"` };
    }
    if (existing.decisionAction === 'approve_once' && existing.canonicalArgsHash !== params.canonicalArgsHash) {
      return { ok: false, code: 'CONSENT_ARGS_MISMATCH', reason: 'Arguments changed after single-use consent was requested' };
    }
    if (!params.consentNonce || existing.approvalNonce !== params.consentNonce) {
      return { ok: false, code: 'INVALID_CONSENT_NONCE', reason: 'Single-use consent approval nonce mismatch' };
    }
    this.db.run("UPDATE consents SET status = 'consumed', consumed_at = ? WHERE id = ? AND status = 'approved' AND consumed_at IS NULL", [Date.now(), params.consentId]);
    if (this.db.getRowsModified() !== 1) {
      return { ok: false, code: 'CONSENT_REPLAY_DETECTED', reason: 'Consent already consumed concurrently' };
    }
    this.persist();
    return { ok: true, code: 'CONSENT_CONSUMED', reason: 'Single-use human consent verified and consumed', consent: this.getConsent(params.consentId)! };
  }

  appendReceipt(input: {
    tokenDigest: string;
    tokenId: string;
    agentId: string;
    provenance: string[];
    toolName: string;
    arguments: Record<string, unknown>;
    decision: ReceiptDecision;
    reason: string;
    approverActor: string;
    consentId?: string | null;
    spendDeltaCents?: number;
  }): AuditReceipt {
    const head = this.queryOne('SELECT sequence, receipt_hash FROM receipts ORDER BY sequence DESC LIMIT 1');
    const sequence = head ? Number(head.sequence) + 1 : 1;
    const prevReceiptHash = head ? String(head.receipt_hash) : GENESIS_RECEIPT_HASH;
    const receipt = createReceipt({ ...input, sequence, prevReceiptHash });
    this.db.run(
      `INSERT INTO receipts (id, sequence, timestamp, token_digest, token_id, agent_id, provenance_json, tool_name, canonical_args_hash, decision, reason, approver_actor, consent_id, spend_delta_cents, prev_receipt_hash, receipt_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        receipt.id,
        receipt.sequence,
        receipt.timestamp,
        receipt.tokenDigest,
        receipt.tokenId,
        receipt.agentId,
        JSON.stringify(receipt.provenance),
        receipt.toolName,
        receipt.canonicalArgsHash,
        receipt.decision,
        receipt.reason,
        receipt.approverActor,
        receipt.consentId,
        receipt.spendDeltaCents,
        receipt.prevReceiptHash,
        receipt.receiptHash,
      ],
    );
    this.persist();
    return receipt;
  }

  listReceipts(): AuditReceipt[] {
    return this.queryAll('SELECT * FROM receipts ORDER BY sequence ASC').map((row) => ({
      id: String(row.id),
      sequence: Number(row.sequence),
      timestamp: Number(row.timestamp),
      tokenDigest: String(row.token_digest),
      tokenId: String(row.token_id),
      agentId: String(row.agent_id),
      provenance: JSON.parse(String(row.provenance_json)) as string[],
      toolName: String(row.tool_name),
      canonicalArgsHash: String(row.canonical_args_hash),
      decision: String(row.decision) as ReceiptDecision,
      reason: String(row.reason),
      approverActor: String(row.approver_actor),
      consentId: row.consent_id !== null ? String(row.consent_id) : null,
      spendDeltaCents: Number(row.spend_delta_cents),
      prevReceiptHash: String(row.prev_receipt_hash),
      receiptHash: String(row.receipt_hash),
    }));
  }
}
