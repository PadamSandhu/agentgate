import { getNestedArg } from '../shared/canonical.ts';
import type { EffectiveConstraints, MacaroonCaveat, ParsedCaveat } from '../shared/types.ts';

function parseListLiteral(rawList: string): string[] {
  const trimmed = rawList.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    throw new Error(`Invalid list literal: ${rawList}`);
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

function parseFiniteNumber(rawNum: string, predicate: string): number {
  const parsed = Number(rawNum.trim());
  if (!Number.isFinite(parsed)) throw new Error(`Invalid numeric value in caveat: ${predicate}`);
  return parsed;
}

function normalizeExpirySeconds(rawLimit: number): number {
  return rawLimit > 1e12 ? Math.floor(rawLimit / 1000) : rawLimit;
}

export function parseCaveat(raw: string): ParsedCaveat {
  const predicate = raw.trim();
  if (!predicate) throw new Error('Caveat predicate cannot be empty');

  const toolsInMatch = predicate.match(/^tools\s+in\s+(\[.*\])$/);
  if (toolsInMatch) {
    const items = parseListLiteral(toolsInMatch[1]);
    if (items.length === 0) throw new Error(`tools caveat must contain at least one tool: ${predicate}`);
    return { raw: predicate, kind: 'tools', operator: 'in', value: items };
  }

  const singleToolMatch = predicate.match(/^tool\s*==\s*([a-zA-Z0-9_.:-]+)$/);
  if (singleToolMatch) {
    return { raw: predicate, kind: 'tools', operator: 'in', value: [singleToolMatch[1]] };
  }

  const scalarRules: Array<[RegExp, ParsedCaveat['kind'], ParsedCaveat['operator'], boolean]> = [
    [/^expires_at\s*<=\s*([0-9.]+)$/, 'expires_at', '<=', true],
    [/^max_invocations\s*<=\s*([0-9]+)$/, 'max_invocations', '<=', true],
    [/^session_spend_limit_cents\s*<=\s*([0-9]+)$/, 'session_spend_limit_cents', '<=', true],
    [/^delegation_depth\s*<=\s*([0-9]+)$/, 'delegation_depth', '<=', true],
    [/^agent_id\s*==\s*([^\s]+)$/, 'agent_id', '==', false],
  ];

  for (const [rx, kind, operator, isNumeric] of scalarRules) {
    const match = predicate.match(rx);
    if (match) {
      return {
        raw: predicate,
        kind,
        operator,
        value: isNumeric ? parseFiniteNumber(match[1], predicate) : match[1].replace(/^['"]|['"]$/g, ''),
      };
    }
  }

  const argInMatch = predicate.match(/^arg\.([a-zA-Z0-9_.]+)\s+in\s+(\[.*\])$/);
  if (argInMatch) {
    const items = parseListLiteral(argInMatch[2]);
    if (items.length === 0) throw new Error(`arg in-set caveat cannot be empty: ${predicate}`);
    return { raw: predicate, kind: 'arg', operator: 'in', argPath: argInMatch[1], value: items };
  }

  const argCmpMatch = predicate.match(/^arg\.([a-zA-Z0-9_.]+)\s*(<=|>=|==|matches)\s*(.+)$/);
  if (argCmpMatch) {
    const [, argPath, rawOp, rawRhs] = argCmpMatch;
    const op = rawOp as '<=' | '>=' | '==' | 'matches';
    const rhs = rawRhs.trim();
    if (op === '<=' || op === '>=') {
      return { raw: predicate, kind: 'arg', operator: op, argPath, value: parseFiniteNumber(rhs, predicate) };
    }
    if (op === 'matches') {
      new RegExp(rhs);
      return { raw: predicate, kind: 'arg', operator: 'matches', argPath, value: rhs };
    }
    return { raw: predicate, kind: 'arg', operator: '==', argPath, value: rhs.replace(/^['"]|['"]$/g, '') };
  }

  throw new Error(`Unsupported caveat predicate: ${predicate}`);
}

export interface CaveatEvaluationContext {
  tool: string;
  arguments: Record<string, unknown>;
  agentId: string;
  nowSeconds: number;
  currentInvocations: number;
  currentSpendCents: number;
  proposedSpendCents: number;
  delegationDepth: number;
}

export interface CaveatEvalOutcome {
  ok: boolean;
  failedPredicate: string | null;
  reason: string | null;
}

export function evaluateCaveatPredicate(parsed: ParsedCaveat, ctx: CaveatEvaluationContext): string | null {
  switch (parsed.kind) {
    case 'tools': {
      const allowed = parsed.value as string[];
      return allowed.includes(ctx.tool) ? null : `Tool "${ctx.tool}" is not in allowed set [${allowed.join(', ')}]`;
    }
    case 'expires_at': {
      const limitSeconds = normalizeExpirySeconds(parsed.value as number);
      return ctx.nowSeconds <= limitSeconds ? null : `Token expired at ${limitSeconds} (current ${ctx.nowSeconds})`;
    }
    case 'max_invocations': {
      const limit = parsed.value as number;
      return ctx.currentInvocations + 1 <= limit ? null : `Invocation count ${ctx.currentInvocations + 1} exceeds max_invocations ${limit}`;
    }
    case 'session_spend_limit_cents': {
      const limit = parsed.value as number;
      const projected = ctx.currentSpendCents + ctx.proposedSpendCents;
      return projected <= limit ? null : `Projected spend ${projected}c exceeds session_spend_limit_cents ${limit}c`;
    }
    case 'agent_id': {
      const expected = String(parsed.value);
      return ctx.agentId === expected ? null : `Caller agentId "${ctx.agentId}" does not match caveat agent_id "${expected}"`;
    }
    case 'delegation_depth': {
      const maxDepth = parsed.value as number;
      return ctx.delegationDepth <= maxDepth ? null : `Delegation depth ${ctx.delegationDepth} exceeds limit ${maxDepth}`;
    }
    case 'arg': {
      const path = parsed.argPath!;
      const actual = getNestedArg(ctx.arguments, path);
      if (actual === undefined || actual === null) return `Missing required argument "${path}" for caveat "${parsed.raw}"`;
      if (parsed.operator === '<=' || parsed.operator === '>=') {
        const numericActual = typeof actual === 'number' ? actual : Number(actual);
        if (!Number.isFinite(numericActual)) return `Argument "${path}" is not numeric`;
        const bound = parsed.value as number;
        if (parsed.operator === '<=' && numericActual > bound) return `Argument "${path}" (${numericActual}) exceeds upper bound ${bound}`;
        if (parsed.operator === '>=' && numericActual < bound) return `Argument "${path}" (${numericActual}) is below lower bound ${bound}`;
        return null;
      }
      const actualStr = String(actual);
      if (parsed.operator === '==') return actualStr === String(parsed.value) ? null : `Argument "${path}" ("${actualStr}") != "${parsed.value}"`;
      if (parsed.operator === 'in') {
        const allowed = parsed.value as string[];
        return allowed.includes(actualStr) ? null : `Argument "${path}" ("${actualStr}") not in [${allowed.join(', ')}]`;
      }
      if (parsed.operator === 'matches') {
        return new RegExp(String(parsed.value)).test(actualStr) ? null : `Argument "${path}" ("${actualStr}") does not match /${parsed.value}/`;
      }
      return null;
    }
  }
}

export function evaluateCaveats(caveats: MacaroonCaveat[], ctx: CaveatEvaluationContext): CaveatEvalOutcome {
  for (const caveat of caveats) {
    let parsed: ParsedCaveat;
    try {
      parsed = parseCaveat(caveat.predicate);
    } catch (err) {
      return { ok: false, failedPredicate: caveat.predicate, reason: err instanceof Error ? err.message : 'Invalid caveat syntax' };
    }
    const failure = evaluateCaveatPredicate(parsed, ctx);
    if (failure) return { ok: false, failedPredicate: caveat.predicate, reason: failure };
  }
  return { ok: true, failedPredicate: null, reason: null };
}

export function computeEffectiveConstraints(caveats: MacaroonCaveat[]): EffectiveConstraints {
  const constraints: EffectiveConstraints = {
    allowedTools: null,
    expiresAt: null,
    maxInvocations: null,
    sessionSpendLimitCents: null,
    agentId: null,
    maxDelegationDepth: null,
    argUpperBounds: {},
    argLowerBounds: {},
    argEquals: {},
    argSets: {},
    argPatterns: {},
  };

  for (const caveat of caveats) {
    const parsed = parseCaveat(caveat.predicate);
    if (parsed.kind === 'tools') {
      const nextSet = parsed.value as string[];
      constraints.allowedTools = constraints.allowedTools === null ? [...nextSet] : constraints.allowedTools.filter((t) => nextSet.includes(t));
    } else if (parsed.kind === 'expires_at') {
      const sec = normalizeExpirySeconds(parsed.value as number);
      constraints.expiresAt = constraints.expiresAt === null ? sec : Math.min(constraints.expiresAt, sec);
    } else if (parsed.kind === 'max_invocations') {
      const val = parsed.value as number;
      constraints.maxInvocations = constraints.maxInvocations === null ? val : Math.min(constraints.maxInvocations, val);
    } else if (parsed.kind === 'session_spend_limit_cents') {
      const val = parsed.value as number;
      constraints.sessionSpendLimitCents = constraints.sessionSpendLimitCents === null ? val : Math.min(constraints.sessionSpendLimitCents, val);
    } else if (parsed.kind === 'agent_id') {
      constraints.agentId = String(parsed.value);
    } else if (parsed.kind === 'delegation_depth') {
      const val = parsed.value as number;
      constraints.maxDelegationDepth = constraints.maxDelegationDepth === null ? val : Math.min(constraints.maxDelegationDepth, val);
    } else if (parsed.kind === 'arg' && parsed.argPath) {
      const path = parsed.argPath;
      if (parsed.operator === '<=') {
        const val = parsed.value as number;
        constraints.argUpperBounds[path] = constraints.argUpperBounds[path] === undefined ? val : Math.min(constraints.argUpperBounds[path], val);
      } else if (parsed.operator === '>=') {
        const val = parsed.value as number;
        constraints.argLowerBounds[path] = constraints.argLowerBounds[path] === undefined ? val : Math.max(constraints.argLowerBounds[path], val);
      } else if (parsed.operator === '==') {
        constraints.argEquals[path] = String(parsed.value);
      } else if (parsed.operator === 'in') {
        const next = parsed.value as string[];
        constraints.argSets[path] = constraints.argSets[path] === undefined ? [...next] : constraints.argSets[path].filter((v) => next.includes(v));
      } else if (parsed.operator === 'matches') {
        constraints.argPatterns[path] = String(parsed.value);
      }
    }
  }
  return constraints;
}

export function validateMonotonicAttenuation(existingCaveats: MacaroonCaveat[], newPredicates: string[]): void {
  const effective = computeEffectiveConstraints(existingCaveats);
  for (const raw of newPredicates) {
    const parsed = parseCaveat(raw);
    if (parsed.kind === 'tools' && effective.allowedTools !== null) {
      const next = parsed.value as string[];
      if (next.some((tool) => !effective.allowedTools!.includes(tool))) {
        throw new Error(`Attenuation cannot widen allowed tools beyond [${effective.allowedTools.join(', ')}]`);
      }
    }
    if (parsed.kind === 'session_spend_limit_cents' && effective.sessionSpendLimitCents !== null && (parsed.value as number) > effective.sessionSpendLimitCents) {
      throw new Error(`Attenuation cannot widen session_spend_limit_cents (${parsed.value}) above parent limit (${effective.sessionSpendLimitCents})`);
    }
    if (parsed.kind === 'max_invocations' && effective.maxInvocations !== null && (parsed.value as number) > effective.maxInvocations) {
      throw new Error(`Attenuation cannot widen max_invocations (${parsed.value}) above parent limit (${effective.maxInvocations})`);
    }
    if (parsed.kind === 'expires_at' && effective.expiresAt !== null && normalizeExpirySeconds(parsed.value as number) > effective.expiresAt) {
      throw new Error(`Attenuation cannot extend expires_at past parent expiry (${effective.expiresAt})`);
    }
    if (parsed.kind === 'arg' && parsed.argPath) {
      const path = parsed.argPath;
      if (parsed.operator === '<=' && effective.argUpperBounds[path] !== undefined && (parsed.value as number) > effective.argUpperBounds[path]) {
        throw new Error(`Attenuation cannot widen arg.${path} <= ${parsed.value} above parent bound ${effective.argUpperBounds[path]}`);
      }
      if (parsed.operator === '>=' && effective.argLowerBounds[path] !== undefined && (parsed.value as number) < effective.argLowerBounds[path]) {
        throw new Error(`Attenuation cannot lower arg.${path} >= ${parsed.value} below parent bound ${effective.argLowerBounds[path]}`);
      }
      if (parsed.operator === 'in' && effective.argSets[path] !== undefined) {
        const next = parsed.value as string[];
        if (next.some((item) => !effective.argSets[path].includes(item))) {
          throw new Error(`Attenuation cannot widen arg.${path} set beyond [${effective.argSets[path].join(', ')}]`);
        }
      }
    }
  }
}
