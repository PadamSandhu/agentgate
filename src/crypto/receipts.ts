import {
  canonicalStringify,
  randomId,
  sha256Hex,
  timingSafeEqualHex,
} from '../shared/canonical.ts';
import type {
  AuditReceipt,
  ReceiptChainVerification,
  ReceiptDecision,
} from '../shared/types.ts';

export const GENESIS_RECEIPT_HASH = '0'.repeat(64);

export interface CreateReceiptInput {
  sequence: number;
  timestamp?: number;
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
  prevReceiptHash: string;
}

export function computeReceiptHash(
  receipt: Omit<AuditReceipt, 'id' | 'receiptHash'>,
): string {
  const payload = canonicalStringify({
    sequence: receipt.sequence,
    timestamp: receipt.timestamp,
    tokenDigest: receipt.tokenDigest,
    tokenId: receipt.tokenId,
    agentId: receipt.agentId,
    provenance: receipt.provenance,
    toolName: receipt.toolName,
    canonicalArgsHash: receipt.canonicalArgsHash,
    decision: receipt.decision,
    reason: receipt.reason,
    approverActor: receipt.approverActor,
    consentId: receipt.consentId,
    spendDeltaCents: receipt.spendDeltaCents,
    prevReceiptHash: receipt.prevReceiptHash,
  });
  return sha256Hex(payload);
}

export function createReceipt(input: CreateReceiptInput): AuditReceipt {
  const timestamp = input.timestamp ?? Date.now();
  const canonicalArgsHash = sha256Hex(canonicalStringify(input.arguments));
  const body: Omit<AuditReceipt, 'id' | 'receiptHash'> = {
    sequence: input.sequence,
    timestamp,
    tokenDigest: input.tokenDigest,
    tokenId: input.tokenId,
    agentId: input.agentId,
    provenance: [...input.provenance],
    toolName: input.toolName,
    canonicalArgsHash,
    decision: input.decision,
    reason: input.reason,
    approverActor: input.approverActor,
    consentId: input.consentId ?? null,
    spendDeltaCents: input.spendDeltaCents ?? 0,
    prevReceiptHash: input.prevReceiptHash,
  };

  return {
    id: randomId('rcpt', 10),
    ...body,
    receiptHash: computeReceiptHash(body),
  };
}

export function verifyReceiptChain(receipts: AuditReceipt[]): ReceiptChainVerification {
  if (receipts.length === 0) {
    return {
      valid: true,
      count: 0,
      headHash: GENESIS_RECEIPT_HASH,
      brokenAtSequence: null,
      error: null,
    };
  }

  const ordered = [...receipts].sort((a, b) => a.sequence - b.sequence);
  let expectedPrevHash = GENESIS_RECEIPT_HASH;

  for (let idx = 0; idx < ordered.length; idx++) {
    const receipt = ordered[idx];
    const expectedSeq = idx + 1;

    if (receipt.sequence !== expectedSeq) {
      return {
        valid: false,
        count: ordered.length,
        headHash: ordered[ordered.length - 1].receiptHash,
        brokenAtSequence: receipt.sequence,
        error: `Sequence gap detected: expected ${expectedSeq}, got ${receipt.sequence}`,
      };
    }

    if (!timingSafeEqualHex(receipt.prevReceiptHash, expectedPrevHash)) {
      return {
        valid: false,
        count: ordered.length,
        headHash: ordered[ordered.length - 1].receiptHash,
        brokenAtSequence: receipt.sequence,
        error: `Broken prevReceiptHash link at sequence ${receipt.sequence}`,
      };
    }

    const recomputed = computeReceiptHash({
      sequence: receipt.sequence,
      timestamp: receipt.timestamp,
      tokenDigest: receipt.tokenDigest,
      tokenId: receipt.tokenId,
      agentId: receipt.agentId,
      provenance: receipt.provenance,
      toolName: receipt.toolName,
      canonicalArgsHash: receipt.canonicalArgsHash,
      decision: receipt.decision,
      reason: receipt.reason,
      approverActor: receipt.approverActor,
      consentId: receipt.consentId,
      spendDeltaCents: receipt.spendDeltaCents,
      prevReceiptHash: receipt.prevReceiptHash,
    });

    if (!timingSafeEqualHex(recomputed, receipt.receiptHash)) {
      return {
        valid: false,
        count: ordered.length,
        headHash: ordered[ordered.length - 1].receiptHash,
        brokenAtSequence: receipt.sequence,
        error: `Receipt digest mismatch at sequence ${receipt.sequence}`,
      };
    }

    expectedPrevHash = receipt.receiptHash;
  }

  return {
    valid: true,
    count: ordered.length,
    headHash: expectedPrevHash,
    brokenAtSequence: null,
    error: null,
  };
}
