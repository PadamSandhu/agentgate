import { z } from 'zod';

export const caveatSchema = z.object({
  id: z.string().min(1),
  predicate: z.string().min(1).max(512),
  addedBy: z.string().min(1).max(128),
  addedAt: z.number().int().nonnegative(),
});

export const macaroonTokenSchema = z.object({
  version: z.literal(1),
  location: z.string().min(1).max(256),
  identifier: z.string().min(1).max(256),
  keyId: z.string().min(1).max(128),
  rootActor: z.string().min(1).max(128),
  caveats: z.array(caveatSchema),
  signature: z.string().regex(/^[0-9a-fA-F]{64}$/),
});

export const mintTokenRequestSchema = z.object({
  rootActor: z.string().min(1).max(128).default('user:ops-lead'),
  location: z.string().min(1).max(256).default('https://agentgate.internal'),
  identifier: z.string().min(1).max(256).optional(),
  caveats: z.array(z.string().min(1).max(512)).default([]),
  ttlSeconds: z.number().int().positive().max(86400 * 30).optional(),
});

export const attenuateTokenRequestSchema = z.object({
  token: z.union([z.string().min(1), macaroonTokenSchema]),
  addedBy: z.string().min(1).max(128),
  caveats: z.array(z.string().min(1).max(512)).min(1),
});

export const revokeTokenRequestSchema = z.object({
  tokenId: z.string().min(1).max(256).optional(),
  token: z.union([z.string().min(1), macaroonTokenSchema]).optional(),
  reason: z.string().min(1).max(256).default('manual_revocation'),
});

export const proxyInvokeRequestSchema = z.object({
  tool: z.string().min(1).max(128),
  arguments: z.record(z.unknown()).default({}),
  agentId: z.string().min(1).max(128),
  capabilityToken: z.union([z.string().min(1), macaroonTokenSchema]),
  consentId: z.string().min(1).max(128).optional(),
  consentNonce: z.string().min(1).max(128).optional(),
});

export const decideConsentRequestSchema = z.object({
  action: z.enum(['approve_once', 'approve_attenuated', 'deny']),
  approverActor: z.string().min(1).max(128),
  reason: z.string().max(512).optional(),
  attenuatedCaveats: z.array(z.string().min(1).max(512)).optional(),
});

export type MintTokenInput = z.infer<typeof mintTokenRequestSchema>;
export type AttenuateTokenInput = z.infer<typeof attenuateTokenRequestSchema>;
export type RevokeTokenInput = z.infer<typeof revokeTokenRequestSchema>;
export type ProxyInvokeInput = z.infer<typeof proxyInvokeRequestSchema>;
export type DecideConsentInput = z.infer<typeof decideConsentRequestSchema>;
