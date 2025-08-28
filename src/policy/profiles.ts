import type { ToolRiskProfile } from '../shared/types.ts';

export const BLOCKED_TOOL_PATTERNS: RegExp[] = [/^shell\./, /^system\./, /^kernel\./, /^admin\.drop_/];

export const DEFAULT_TOOL_PROFILES: Record<string, ToolRiskProfile> = {
  'orders.get': {
    tool: 'orders.get',
    riskTier: 'read',
    category: 'read_only',
    requiresStepUp: false,
    defaultCostCents: 0,
    baselineLimits: {},
    irreversibleEffects: [],
    targetTemplate: 'order:{order_id}',
  },
  'orders.list': {
    tool: 'orders.list',
    riskTier: 'read',
    category: 'read_only',
    requiresStepUp: false,
    defaultCostCents: 0,
    baselineLimits: { limit: 50 },
    irreversibleEffects: [],
    targetTemplate: 'orders:query',
  },
  'catalog.search': {
    tool: 'catalog.search',
    riskTier: 'read',
    category: 'read_only',
    requiresStepUp: false,
    defaultCostCents: 0,
    baselineLimits: { limit: 25 },
    irreversibleEffects: [],
    targetTemplate: 'catalog:search',
  },
  'refunds.create': {
    tool: 'refunds.create',
    riskTier: 'mutate',
    category: 'financial_mutation',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: { amount_cents: 5000 },
    irreversibleEffects: ['Debits merchant settlement balance', 'Issues irreversible payment network credit'],
    targetTemplate: 'order:{order_id}',
  },
  'payouts.transfer': {
    tool: 'payouts.transfer',
    riskTier: 'mutate',
    category: 'financial_mutation',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: { amount_cents: 10000 },
    irreversibleEffects: ['Initiates external ACH/wire settlement transfer', 'Cannot be recalled after clearing window'],
    targetTemplate: 'payout:{recipient_domain}',
  },
  'users.export_pii': {
    tool: 'users.export_pii',
    riskTier: 'egress',
    category: 'external_egress',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: { limit: 100 },
    irreversibleEffects: ['Exports customer PII fields outside boundary', 'Creates regulated data egress audit event'],
    targetTemplate: 'dataset:users:{recipient_domain}',
  },
  'webhooks.register': {
    tool: 'webhooks.register',
    riskTier: 'egress',
    category: 'privilege_change',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: {},
    irreversibleEffects: ['Streams live operational events to external HTTPS endpoint', 'Persists outbound subscription until revoked'],
    targetTemplate: 'webhook:{url}',
  },
  'records.delete': {
    tool: 'records.delete',
    riskTier: 'destructive',
    category: 'destructive_write',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: { count: 1 },
    irreversibleEffects: ['Permanently purges primary ledger rows', 'Invalidates downstream references'],
    targetTemplate: 'table:{table}:{record_id}',
  },
  'email.send': {
    tool: 'email.send',
    riskTier: 'egress',
    category: 'external_egress',
    requiresStepUp: true,
    defaultCostCents: 0,
    baselineLimits: { recipient_count: 1 },
    irreversibleEffects: ['Transmits external SMTP message to recipient domain'],
    targetTemplate: 'email:{recipient_domain}',
  },
};

export function isToolBlocked(toolName: string): boolean {
  return BLOCKED_TOOL_PATTERNS.some((pattern) => pattern.test(toolName));
}

export function resolveToolProfile(toolName: string): ToolRiskProfile {
  const exact = DEFAULT_TOOL_PROFILES[toolName];
  if (exact) return exact;
  const lower = toolName.toLowerCase();
  const looksRead = lower.endsWith('.get') || lower.endsWith('.list') || lower.endsWith('.read') || lower.endsWith('.search');
  if (looksRead) {
    return { tool: toolName, riskTier: 'read', category: 'read_only', requiresStepUp: false, defaultCostCents: 0, baselineLimits: { limit: 50 }, irreversibleEffects: [], targetTemplate: `${toolName}:read` };
  }
  return { tool: toolName, riskTier: 'mutate', category: 'destructive_write', requiresStepUp: true, defaultCostCents: 0, baselineLimits: {}, irreversibleEffects: [`Executes unverified mutating tool "${toolName}"`], targetTemplate: `${toolName}:mutation` };
}

export function extractSpendDeltaCents(_toolName: string, args: Record<string, unknown>, profile: ToolRiskProfile): number {
  const raw = args.amount_cents ?? args.amountCents;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return profile.riskTier === 'read' ? 0 : profile.defaultCostCents;
}
