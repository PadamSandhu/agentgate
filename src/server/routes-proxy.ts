import { Hono } from 'hono';
import { evaluateCaveats, parseCaveat } from '../crypto/caveats.ts';
import { computeDelegationDepth, deserializeMacaroon } from '../crypto/macaroon.ts';
import { verifyReceiptChain } from '../crypto/receipts.ts';
import { evaluatePolicy } from '../policy/evaluator.ts';
import { executeDownstreamTool } from '../policy/tool-executor.ts';
import { canonicalStringify, sha256Hex } from '../shared/canonical.ts';
import { decideConsentRequestSchema, proxyInvokeRequestSchema } from '../shared/schemas.ts';
import type { MacaroonCaveat } from '../shared/types.ts';
import type { SseEventBus } from './sse.ts';
import type { AgentGateStore } from './store.ts';

export function createProxyRoutes(store: AgentGateStore, bus: SseEventBus): Hono {
  const router = new Hono();

  router.post('/proxy/invoke', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = proxyInvokeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid proxy invoke request' }, 400);
    }

    const { tool, arguments: args, agentId, capabilityToken, consentId, consentNonce } = parsed.data;
    let token;
    try {
      token = deserializeMacaroon(capabilityToken);
    } catch (err) {
      return c.json(
        {
          status: 'denied',
          decision: 'deny',
          code: 'INVALID_TOKEN_FORMAT',
          reason: err instanceof Error ? err.message : 'Malformed capability token',
        },
        403,
      );
    }

    const spendSnapshot = store.getSpendSnapshot(token.identifier);
    const evaluation = evaluatePolicy({
      tool,
      arguments: args,
      agentId,
      token,
      rootKey: store.getRootKey(token.keyId),
      revoked: store.isTokenRevoked(token.identifier),
      spendSnapshot,
      recentRateCount: store.getRecentRateCount(token.identifier),
    });

    const denyCall = (
      code: string,
      reason: string,
      approverActor: string,
      failedCaveat: string | null = null,
      boundConsentId: string | null = null,
    ) => {
      const receipt = store.appendReceipt({
        tokenDigest: evaluation.tokenDigest,
        tokenId: evaluation.tokenId,
        agentId,
        provenance: evaluation.provenance,
        toolName: tool,
        arguments: args,
        decision: 'deny',
        reason: `${code}: ${reason}`,
        approverActor,
        consentId: boundConsentId,
      });
      bus.publish('invocation.denied', { tool, agentId, code, reason, consentId: boundConsentId, receiptId: receipt.id });
      return c.json({ status: 'denied', decision: 'deny', code, reason, failedCaveat, receipt }, 403);
    };

    const executeAndRespond = (code: string, reason: string, approverActor: string, boundConsentId: string | null) => {
      const result = executeDownstreamTool(tool, args);
      const updatedSpend = store.recordUsage(evaluation.tokenId, agentId, evaluation.spendDeltaCents);
      updatedSpend.spendLimitCents = evaluation.effectiveConstraints.sessionSpendLimitCents;
      updatedSpend.maxInvocations = evaluation.effectiveConstraints.maxInvocations;
      const receipt = store.appendReceipt({
        tokenDigest: evaluation.tokenDigest,
        tokenId: evaluation.tokenId,
        agentId,
        provenance: evaluation.provenance,
        toolName: tool,
        arguments: args,
        decision: 'allow',
        reason,
        approverActor,
        consentId: boundConsentId,
        spendDeltaCents: evaluation.spendDeltaCents,
      });
      bus.publish('invocation.allowed', { tool, agentId, consentId: boundConsentId, spendDeltaCents: evaluation.spendDeltaCents, receiptId: receipt.id });
      return c.json({ status: 'executed', decision: 'allow', code, result, spendSnapshot: updatedSpend, receipt });
    };

    if (evaluation.decision === 'deny') {
      return denyCall(evaluation.code, evaluation.reason, 'policy-firewall', evaluation.failedCaveat);
    }

    if (consentId) {
      const consumed = store.consumeApprovedConsent({
        consentId,
        consentNonce,
        tokenDigest: evaluation.tokenDigest,
        toolName: tool,
        canonicalArgsHash: sha256Hex(canonicalStringify(args)),
      });
      if (!consumed.ok || !consumed.consent) {
        return denyCall(consumed.code, consumed.reason, 'consent-gate', null, consentId);
      }

      if (consumed.consent.decisionAction === 'approve_attenuated' && consumed.consent.attenuatedCaveats.length > 0) {
        const extraCaveats: MacaroonCaveat[] = consumed.consent.attenuatedCaveats.map((predicate, idx) => ({
          id: `att_${idx}`,
          predicate,
          addedBy: consumed.consent!.approverActor ?? 'human-approver',
          addedAt: consumed.consent!.decidedAt ?? Date.now(),
        }));
        const attOutcome = evaluateCaveats(extraCaveats, {
          tool,
          arguments: args,
          agentId,
          nowSeconds: Math.floor(Date.now() / 1000),
          currentInvocations: spendSnapshot.invocationCount,
          currentSpendCents: spendSnapshot.cumulativeSpendCents,
          proposedSpendCents: evaluation.spendDeltaCents,
          delegationDepth: computeDelegationDepth(token),
        });
        if (!attOutcome.ok) {
          return denyCall(
            'ATTENUATED_CAVEAT_VIOLATION',
            attOutcome.reason ?? 'Attenuated caveat violated',
            consumed.consent.approverActor ?? 'human-approver',
            attOutcome.failedPredicate,
            consentId,
          );
        }
      }

      return executeAndRespond(
        'EXECUTED_WITH_CONSENT',
        `Executed after single-use consent (${consumed.consent.decisionAction})`,
        consumed.consent.approverActor ?? 'human-approver',
        consentId,
      );
    }

    if (evaluation.decision === 'step_up_consent' && evaluation.blastRadius) {
      const consent = store.createConsentRequest({
        tokenId: evaluation.tokenId,
        tokenDigest: evaluation.tokenDigest,
        agentId,
        provenance: evaluation.provenance,
        toolName: tool,
        arguments: args,
        caveats: token.caveats,
        blastRadius: evaluation.blastRadius,
      });
      const receipt = store.appendReceipt({
        tokenDigest: evaluation.tokenDigest,
        tokenId: evaluation.tokenId,
        agentId,
        provenance: evaluation.provenance,
        toolName: tool,
        arguments: args,
        decision: 'step_up_consent',
        reason: evaluation.reason,
        approverActor: 'policy-firewall',
        consentId: consent.id,
      });
      bus.publish('consent.requested', {
        consentId: consent.id,
        tool,
        agentId,
        provenance: evaluation.provenance,
        severity: evaluation.blastRadius.severity,
        affectedResource: evaluation.blastRadius.affectedResource,
      });
      return c.json(
        {
          status: 'step_up_required',
          decision: 'step_up_consent',
          code: evaluation.code,
          reason: evaluation.reason,
          consentId: consent.id,
          expiresAt: consent.expiresAt,
          provenance: evaluation.provenance,
          blastRadius: evaluation.blastRadius,
          receipt,
        },
        202,
      );
    }

    return executeAndRespond(evaluation.code, evaluation.reason, 'policy-firewall', null);
  });

  router.get('/consents', (c) => c.json({ consents: store.listConsents(c.req.query('status')) }));

  router.get('/consents/:id', (c) => {
    const consent = store.getConsent(c.req.param('id'));
    return consent ? c.json({ consent }) : c.json({ error: 'Consent request not found' }, 404);
  });

  router.post('/consents/:id/decide', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = decideConsentRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid consent decision payload' }, 400);
    }

    const { action, approverActor, reason, attenuatedCaveats } = parsed.data;
    if (action === 'approve_attenuated') {
      if (!attenuatedCaveats || attenuatedCaveats.length === 0) {
        return c.json({ error: 'attenuatedCaveats must be provided for approve_attenuated' }, 400);
      }
      try {
        for (const raw of attenuatedCaveats) parseCaveat(raw);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Invalid attenuated caveat' }, 400);
      }
    }

    const outcome = store.decideConsent({ id: c.req.param('id'), action, approverActor, reason, attenuatedCaveats });
    if (!outcome.ok || !outcome.consent) {
      return c.json({ error: outcome.error ?? 'Consent decision rejected' }, outcome.statusCode as 404 | 409 | 410);
    }

    const consent = outcome.consent;
    const receipt = store.appendReceipt({
      tokenDigest: consent.tokenDigest,
      tokenId: consent.tokenId,
      agentId: consent.agentId,
      provenance: consent.provenance,
      toolName: consent.toolName,
      arguments: consent.arguments,
      decision: action,
      reason: reason ?? `Human decision: ${action}`,
      approverActor,
      consentId: consent.id,
    });
    bus.publish('consent.decided', { consentId: consent.id, action, status: consent.status, approverActor, receiptId: receipt.id });
    return c.json({ consent, receipt });
  });

  router.get('/receipts', (c) => {
    const receipts = store.listReceipts();
    return c.json({ receipts, verification: verifyReceiptChain(receipts) });
  });

  router.get('/receipts/verify', (c) => {
    const receipts = store.listReceipts();
    return c.json({ verification: verifyReceiptChain(receipts), receiptCount: receipts.length });
  });

  router.get('/events', (c) =>
    bus.createSseResponse({ includeSnapshot: true, closeAfterSnapshot: c.req.query('once') === '1' }),
  );

  return router;
}
