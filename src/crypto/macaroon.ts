import {
  canonicalStringify,
  hmacSha256Raw,
  randomId,
  sha256Hex,
  timingSafeEqualHex,
} from '../shared/canonical.ts';
import { macaroonTokenSchema } from '../shared/schemas.ts';
import type { MacaroonCaveat, MacaroonToken } from '../shared/types.ts';
import { parseCaveat, validateMonotonicAttenuation } from './caveats.ts';

function canonicalCaveatPayload(caveat: MacaroonCaveat): string {
  return canonicalStringify({
    id: caveat.id,
    predicate: caveat.predicate,
    addedBy: caveat.addedBy,
    addedAt: caveat.addedAt,
  });
}

export interface MintMacaroonOptions {
  rootKey: string;
  keyId: string;
  rootActor: string;
  location?: string;
  identifier?: string;
  predicates?: string[];
  nowMs?: number;
}

export function mintMacaroon(opts: MintMacaroonOptions): MacaroonToken {
  const nowMs = opts.nowMs ?? Date.now();
  const identifier = opts.identifier ?? randomId('tok', 16);
  const location = opts.location ?? 'https://agentgate.internal';
  const predicates = opts.predicates ?? [];

  let currentSig = hmacSha256Raw(Buffer.from(opts.rootKey, 'utf8'), identifier);
  const caveats: MacaroonCaveat[] = [];

  for (const rawPredicate of predicates) {
    const parsed = parseCaveat(rawPredicate);
    const caveat: MacaroonCaveat = {
      id: randomId('cav', 8),
      predicate: parsed.raw,
      addedBy: opts.rootActor,
      addedAt: nowMs,
    };
    currentSig = hmacSha256Raw(currentSig, canonicalCaveatPayload(caveat));
    caveats.push(caveat);
  }

  return {
    version: 1,
    location,
    identifier,
    keyId: opts.keyId,
    rootActor: opts.rootActor,
    caveats,
    signature: currentSig.toString('hex'),
  };
}

export interface AttenuateOptions {
  enforceMonotonic?: boolean;
  nowMs?: number;
}

export function attenuateMacaroon(
  parentToken: MacaroonToken,
  addedBy: string,
  predicates: string[],
  opts: AttenuateOptions = {},
): MacaroonToken {
  if (predicates.length === 0) {
    throw new Error('At least one caveat predicate is required to attenuate a token');
  }
  const enforceMonotonic = opts.enforceMonotonic ?? true;
  if (enforceMonotonic) {
    validateMonotonicAttenuation(parentToken.caveats, predicates);
  }

  const nowMs = opts.nowMs ?? Date.now();
  let currentSig: Buffer = Buffer.from(parentToken.signature, 'hex');
  if (currentSig.length !== 32) {
    throw new Error('Parent token has malformed HMAC signature length');
  }

  const nextCaveats: MacaroonCaveat[] = [...parentToken.caveats];
  for (const rawPredicate of predicates) {
    const parsed = parseCaveat(rawPredicate);
    const caveat: MacaroonCaveat = {
      id: randomId('cav', 8),
      predicate: parsed.raw,
      addedBy,
      addedAt: nowMs,
    };
    currentSig = hmacSha256Raw(currentSig, canonicalCaveatPayload(caveat));
    nextCaveats.push(caveat);
  }

  return {
    version: 1,
    location: parentToken.location,
    identifier: parentToken.identifier,
    keyId: parentToken.keyId,
    rootActor: parentToken.rootActor,
    caveats: nextCaveats,
    signature: currentSig.toString('hex'),
  };
}

export interface SignatureVerificationResult {
  valid: boolean;
  chainHashes: string[];
  error: string | null;
}

export function verifyMacaroonSignature(
  token: MacaroonToken,
  rootKey: string,
): SignatureVerificationResult {
  let currentSig = hmacSha256Raw(Buffer.from(rootKey, 'utf8'), token.identifier);
  const chainHashes: string[] = [currentSig.toString('hex')];

  for (const caveat of token.caveats) {
    currentSig = hmacSha256Raw(currentSig, canonicalCaveatPayload(caveat));
    chainHashes.push(currentSig.toString('hex'));
  }

  const expectedHex = currentSig.toString('hex');
  const valid = timingSafeEqualHex(expectedHex, token.signature);
  return {
    valid,
    chainHashes,
    error: valid ? null : 'Macaroon HMAC-SHA256 signature verification failed',
  };
}

export function serializeMacaroon(token: MacaroonToken): string {
  return Buffer.from(JSON.stringify(token), 'utf8').toString('base64url');
}

export function deserializeMacaroon(input: string | MacaroonToken): MacaroonToken {
  let rawObject: unknown;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('{')) {
      rawObject = JSON.parse(trimmed);
    } else {
      const decoded = Buffer.from(trimmed, 'base64url').toString('utf8');
      rawObject = JSON.parse(decoded);
    }
  } else {
    rawObject = input;
  }

  const parsed = macaroonTokenSchema.safeParse(rawObject);
  if (!parsed.success) {
    throw new Error(`Invalid macaroon token structure: ${parsed.error.issues[0]?.message ?? 'parse error'}`);
  }
  return parsed.data;
}

export function computeTokenDigest(token: MacaroonToken): string {
  return sha256Hex(canonicalStringify(token));
}

export function extractProvenance(token: MacaroonToken): string[] {
  const hops: string[] = [token.rootActor];
  for (const caveat of token.caveats) {
    if (hops[hops.length - 1] !== caveat.addedBy) {
      hops.push(caveat.addedBy);
    }
  }
  return hops;
}

export function computeDelegationDepth(token: MacaroonToken): number {
  const hops = extractProvenance(token);
  return Math.max(0, hops.length - 1);
}
