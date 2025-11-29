import { Hono } from 'hono';
import { computeEffectiveConstraints } from '../crypto/caveats.ts';
import {
  attenuateMacaroon,
  computeTokenDigest,
  deserializeMacaroon,
  extractProvenance,
  mintMacaroon,
  serializeMacaroon,
  verifyMacaroonSignature,
} from '../crypto/macaroon.ts';
import {
  attenuateTokenRequestSchema,
  mintTokenRequestSchema,
  revokeTokenRequestSchema,
} from '../shared/schemas.ts';
import type { SseEventBus } from './sse.ts';
import type { AgentGateStore } from './store.ts';

export function createTokenRoutes(store: AgentGateStore, bus: SseEventBus): Hono {
  const router = new Hono();

  router.get('/tokens', (c) => {
    return c.json({ tokens: store.listTokens() });
  });

  router.post('/tokens/mint', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = mintTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid mint payload' }, 400);
    }

    const { keyId, secretHex } = store.ensureDefaultRootKey();
    const predicates = [...parsed.data.caveats];
    if (parsed.data.ttlSeconds) {
      const expiresAt = Math.floor(Date.now() / 1000) + parsed.data.ttlSeconds;
      predicates.push(`expires_at <= ${expiresAt}`);
    }

    try {
      const token = mintMacaroon({
        rootKey: secretHex,
        keyId,
        rootActor: parsed.data.rootActor,
        location: parsed.data.location,
        identifier: parsed.data.identifier,
        predicates,
      });
      const summary = store.saveTokenRecord(token);
      return c.json(
        {
          token,
          serializedToken: summary.serializedToken,
          tokenId: summary.tokenId,
          tokenDigest: summary.tokenDigest,
          provenance: summary.provenance,
          effectiveConstraints: computeEffectiveConstraints(token.caveats),
        },
        201,
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to mint capability token' },
        400,
      );
    }
  });

  router.post('/tokens/attenuate', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = attenuateTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid attenuate payload' },
        400,
      );
    }

    try {
      const parentToken = deserializeMacaroon(parsed.data.token);
      const rootKey = store.getRootKey(parentToken.keyId);
      if (rootKey) {
        const sigCheck = verifyMacaroonSignature(parentToken, rootKey);
        if (!sigCheck.valid) {
          return c.json({ error: 'Cannot attenuate token with invalid HMAC signature' }, 403);
        }
      }

      const attenuated = attenuateMacaroon(
        parentToken,
        parsed.data.addedBy,
        parsed.data.caveats,
      );
      const serializedToken = serializeMacaroon(attenuated);
      const tokenDigest = computeTokenDigest(attenuated);
      const provenance = extractProvenance(attenuated);

      return c.json(
        {
          token: attenuated,
          serializedToken,
          tokenId: attenuated.identifier,
          tokenDigest,
          provenance,
          effectiveConstraints: computeEffectiveConstraints(attenuated.caveats),
        },
        201,
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to attenuate token' },
        400,
      );
    }
  });

  router.post('/tokens/revoke', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = revokeTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid revoke payload' },
        400,
      );
    }

    let tokenId = parsed.data.tokenId;
    let tokenDigest: string | undefined;

    if (!tokenId && parsed.data.token) {
      try {
        const tok = deserializeMacaroon(parsed.data.token);
        tokenId = tok.identifier;
        tokenDigest = computeTokenDigest(tok);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Invalid token for revocation' },
          400,
        );
      }
    }

    if (!tokenId) {
      return c.json({ error: 'Either tokenId or token is required' }, 400);
    }

    const { revokedAt } = store.revokeToken(tokenId, parsed.data.reason, tokenDigest);
    bus.publish('token.revoked', { tokenId, reason: parsed.data.reason, revokedAt });
    return c.json({ revoked: true, tokenId, reason: parsed.data.reason, revokedAt });
  });

  router.post('/tokens/inspect', async (c) => {
    const body = await c.req.json().catch(() => null);
    const rawToken = body && typeof body === 'object' ? (body as Record<string, unknown>).token : null;
    if (!rawToken || (typeof rawToken !== 'string' && typeof rawToken !== 'object')) {
      return c.json({ error: 'token is required' }, 400);
    }

    try {
      const token = deserializeMacaroon(rawToken as string);
      const rootKey = store.getRootKey(token.keyId);
      const sigResult = rootKey
        ? verifyMacaroonSignature(token, rootKey)
        : { valid: false, chainHashes: [], error: `Unknown keyId ${token.keyId}` };
      const revoked = store.isTokenRevoked(token.identifier);
      const effectiveConstraints = computeEffectiveConstraints(token.caveats);
      const spendSnapshot = store.getSpendSnapshot(token.identifier);
      spendSnapshot.spendLimitCents = effectiveConstraints.sessionSpendLimitCents;
      spendSnapshot.maxInvocations = effectiveConstraints.maxInvocations;

      return c.json({
        token,
        tokenId: token.identifier,
        tokenDigest: computeTokenDigest(token),
        signatureValid: sigResult.valid,
        signatureError: sigResult.error,
        chainHashes: sigResult.chainHashes,
        provenance: extractProvenance(token),
        revoked,
        effectiveConstraints,
        spendSnapshot,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Invalid token' },
        400,
      );
    }
  });

  return router;
}
