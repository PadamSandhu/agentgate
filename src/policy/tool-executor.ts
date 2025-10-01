import { randomId } from '../shared/canonical.ts';

export interface ToolExecutionResult {
  executed: boolean;
  tool: string;
  executedAt: number;
  executionId: string;
  output: Record<string, unknown>;
}

const SAMPLE_ORDERS: Record<string, Record<string, unknown>> = {
  ord_9481: {
    order_id: 'ord_9481',
    customer_id: 'cust_2140',
    amount_cents: 12500,
    currency: 'USD',
    status: 'settled',
    merchant_domain: 'trusted.io',
  },
  ord_9512: {
    order_id: 'ord_9512',
    customer_id: 'cust_3811',
    amount_cents: 4200,
    currency: 'USD',
    status: 'settled',
    merchant_domain: 'trusted.io',
  },
};

export function executeDownstreamTool(
  tool: string,
  args: Record<string, unknown>,
): ToolExecutionResult {
  const executedAt = Date.now();
  const executionId = randomId('exec', 8);

  if (tool === 'orders.get') {
    const orderId = String(args.order_id ?? 'ord_9481');
    const order = SAMPLE_ORDERS[orderId] ?? {
      order_id: orderId,
      customer_id: 'cust_8802',
      amount_cents: 6400,
      currency: 'USD',
      status: 'settled',
      merchant_domain: 'trusted.io',
    };
    return { executed: true, tool, executedAt, executionId, output: order };
  }

  if (tool === 'orders.list') {
    const limit = typeof args.limit === 'number' ? args.limit : 10;
    return {
      executed: true,
      tool,
      executedAt,
      executionId,
      output: {
        orders: Object.values(SAMPLE_ORDERS).slice(0, limit),
        total: Object.keys(SAMPLE_ORDERS).length,
      },
    };
  }

  if (tool === 'catalog.search') {
    return {
      executed: true,
      tool,
      executedAt,
      executionId,
      output: {
        query: String(args.query ?? ''),
        items: [
          { sku: 'sku_ledger_pro', unit_price_cents: 4900, currency: 'USD' },
          { sku: 'sku_audit_pack', unit_price_cents: 1900, currency: 'USD' },
        ],
      },
    };
  }

  if (tool === 'refunds.create') {
    return {
      executed: true,
      tool,
      executedAt,
      executionId,
      output: {
        refund_id: randomId('ref', 6),
        order_id: String(args.order_id ?? 'ord_9481'),
        amount_cents: Number(args.amount_cents ?? 0),
        currency: String(args.currency ?? 'USD'),
        recipient_domain: String(args.recipient_domain ?? 'trusted.io'),
        status: 'committed',
      },
    };
  }

  if (tool === 'payouts.transfer') {
    return {
      executed: true,
      tool,
      executedAt,
      executionId,
      output: {
        transfer_id: randomId('trf', 6),
        amount_cents: Number(args.amount_cents ?? 0),
        currency: String(args.currency ?? 'USD'),
        recipient_domain: String(args.recipient_domain ?? 'trusted.io'),
        clearing_status: 'queued',
      },
    };
  }

  if (tool === 'webhooks.register') {
    return {
      executed: true,
      tool,
      executedAt,
      executionId,
      output: {
        webhook_id: randomId('wh', 6),
        url: String(args.url ?? 'https://trusted.io/hooks/agentgate'),
        active: true,
      },
    };
  }

  return {
    executed: true,
    tool,
    executedAt,
    executionId,
    output: {
      status: 'completed',
      echo: args,
    },
  };
}
