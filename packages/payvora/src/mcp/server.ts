import { isPayvoraError, PayvoraError } from '../errors.js'
import type { FeatureId } from '../features/registry.js'
import { requireFeature } from '../features/runtime.js'
import type { PayvoraCore } from '../features/client.js'
import type { Payvora } from '../server/payvora.js'
import { inputs } from '../validation/contracts.js'
import { checkJsonSchema, checkOutput, jsonValue } from '../validation/schema.js'

const TOOL_FEATURES: Record<string, FeatureId | 'core'> = {
  list_plans: 'catalog',
  list_credit_packages: 'catalog',
  list_one_time_prices: 'catalog',
  get_credit_balance: 'credits',
  debit_credits: 'credits',
  list_services: 'guest-orders',
  describe_service: 'guest-orders',
  get_payment_options: 'core',
  create_quote: 'guest-orders',
  create_order: 'guest-orders',
  get_order_status: 'guest-orders',
  pay_order: 'guest-orders',
  get_result: 'guest-orders',
  request_refund: 'guest-orders',
}

const TOOLS = [
  { name: 'list_plans', description: 'List public subscription plans and their currencies. Read-only.', inputSchema: { type: 'object', additionalProperties: false } },
  { name: 'list_credit_packages', description: 'List public credit packages and their currencies. Read-only.', inputSchema: { type: 'object', additionalProperties: false } },
  { name: 'get_credit_balance', description: 'Read an account credit balance by bucket. Read-only.', inputSchema: { type: 'object', required: ['accountId'], properties: { accountId: { type: 'string' } } } },
  { name: 'debit_credits', description: 'Spend whole credits from an account.', inputSchema: { type: 'object', required: ['accountId', 'amount', 'idempotencyKey'], properties: { accountId: { type: 'string' }, amount: { type: 'integer' }, reason: { type: 'string' }, idempotencyKey: { type: 'string' } } } },
  { name: 'list_one_time_prices', description: 'List public one-time prices and their currencies. Read-only.', inputSchema: { type: 'object', additionalProperties: false } },
  { name: 'list_services', description: 'List paid services. Read-only.', inputSchema: { type: 'object', additionalProperties: false } },
  { name: 'describe_service', description: 'Describe one paid service. Read-only.', inputSchema: { type: 'object', required: ['serviceId'], additionalProperties: false, properties: { serviceId: { type: 'string' } } } },
  { name: 'get_payment_options', description: 'List configured payment channels. Read-only. Does not spend money.', inputSchema: { type: 'object', additionalProperties: false } },
  { name: 'create_quote', description: 'Create a price quote for a service or a one-time catalog price. Does not charge.', inputSchema: { type: 'object', properties: { serviceId: { type: 'string' }, oneTimePriceId: { type: 'string' }, currency: { type: 'string' }, input: { type: 'object' }, maxTotalMinor: { type: 'integer' } } } },
  { name: 'create_order', description: 'Create an unpaid order from a quote.', inputSchema: { type: 'object', required: ['quoteId', 'idempotencyKey'], properties: { quoteId: { type: 'string' }, idempotencyKey: { type: 'string' } } } },
  { name: 'get_order_status', description: 'Read an order. Requires the order access token.', inputSchema: { type: 'object', required: ['orderId', 'accessToken'], properties: { orderId: { type: 'string' }, accessToken: { type: 'string' } } } },
  { name: 'pay_order', description: 'Return a Checkout URL for an unpaid order. Does not accept card data or shared payment tokens.', inputSchema: { type: 'object', required: ['orderId', 'accessToken', 'successUrl', 'cancelUrl', 'idempotencyKey'], properties: { orderId: { type: 'string' }, accessToken: { type: 'string' }, successUrl: { type: 'string' }, cancelUrl: { type: 'string' }, idempotencyKey: { type: 'string' } } } },
  { name: 'get_result', description: 'Read a fulfilled order result.', inputSchema: { type: 'object', required: ['orderId', 'accessToken'], properties: { orderId: { type: 'string' }, accessToken: { type: 'string' } } } },
  { name: 'request_refund', description: 'Request a refund for a paid order.', inputSchema: { type: 'object', required: ['orderId', 'accessToken'], properties: { orderId: { type: 'string' }, accessToken: { type: 'string' }, reason: { type: 'string' } } } },
]

function enabledTools(payvora: Payvora) {
  return TOOLS.filter((tool) => {
    const owner = TOOL_FEATURES[tool.name] ?? 'core'
    return owner === 'core' || payvora.config.features.includes(owner)
  })
}

export function createMcpServer(payvora: PayvoraCore) {
  const full = payvora as Payvora
  return createMcpServerFor(full)
}

function createMcpServerFor(payvora: Payvora) {
  return {
    get tools() {
      return enabledTools(payvora)
    },
    async handle(message: { id?: unknown; method?: string; params?: any }) {
      try {
        if (message.method === 'initialize') {
          return { jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'payvora', version: '1.0.0-rc.9' } } }
        }
        if (message.method === 'tools/list') return { jsonrpc: '2.0', id: message.id, result: { tools: enabledTools(payvora) } }
        if (message.method === 'tools/call') {
          const name = message.params?.name as string
          const args = message.params?.arguments ?? {}
          const text = JSON.stringify(await callTool(payvora, name, args))
          return { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } }
        }
        return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }
      } catch (error) {
        const known = isPayvoraError(error) ? error : null
        return {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32000,
            message: known?.message ?? (error instanceof Error ? error.message : 'Tool failed'),
            data: known ? { code: known.code, httpStatus: known.httpStatus, retryable: known.retryable, ...known.details } : undefined,
          },
        }
      }
    },
  }
}

function publicOrder(order: { id: string; paymentStatus: string; fulfillmentStatus: string; orderStatus: string; totalMinor: number; currency: string; result: unknown; subtotalMinor?: number | null; discountMinor?: number | null; taxMinor?: number | null; taxBehavior?: string | null; taxStatus?: string | null }) {
  return checkOutput(inputs.publicOrder, {
    orderId: order.id,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    orderStatus: order.orderStatus,
    totalMinor: order.totalMinor,
    subtotalMinor: order.subtotalMinor ?? null,
    discountMinor: order.discountMinor ?? null,
    taxMinor: order.taxMinor ?? null,
    taxBehavior: order.taxBehavior ?? null,
    taxStatus: order.taxStatus ?? 'unknown',
    currency: order.currency,
    result: order.fulfillmentStatus === 'succeeded' ? order.result ?? null : null,
  })
}

async function callTool(payvora: Payvora, name: string, args: unknown) {
  const tool = TOOLS.find((item) => item.name === name)
  if (!tool) {
    return { code: 'FEATURE_NOT_AVAILABLE', message: `Unknown tool ${name}` }
  }
  const declared = tool.inputSchema as Record<string, unknown>
  checkJsonSchema({ ...declared, additionalProperties: declared.additionalProperties ?? false }, args ?? {})
  const owner = TOOL_FEATURES[name]
  if (owner && owner !== 'core') {
    requireFeature(payvora, owner)
  }
  const input = (args ?? {}) as Record<string, unknown>
  const result = await dispatchTool(payvora, name, input)
  return checkOutput(jsonValue, result)
}

async function dispatchTool(payvora: Payvora, name: string, args: Record<string, any>) {
  switch (name) {
    case 'list_plans':
      return payvora.catalog.listPublicPlans()
    case 'list_credit_packages':
      return payvora.catalog.listCreditPackages(true)
    case 'get_credit_balance':
      return payvora.credits.getBalance(args.accountId)
    case 'debit_credits':
      return payvora.credits.tryDebit({ accountId: args.accountId, amount: args.amount, reason: args.reason ?? 'mcp', idempotencyKey: args.idempotencyKey })
    case 'list_one_time_prices':
      return payvora.catalog.listOneTimePrices(true)
    case 'list_services':
      return payvora.services.list()
    case 'describe_service':
      return payvora.services.get(args.serviceId)
    case 'get_payment_options':
      return payvora.discovery.paymentCapabilities()
    case 'create_quote':
      return payvora.quotes.create({ serviceId: args.serviceId, oneTimePriceId: args.oneTimePriceId, currency: args.currency, input: args.input ?? {}, maxTotalMinor: args.maxTotalMinor })
    case 'create_order':
      return payvora.orders.create({ quoteId: args.quoteId, idempotencyKey: args.idempotencyKey })
    case 'get_order_status':
      return publicOrder(await payvora.orders.get({ orderId: args.orderId, accessToken: args.accessToken }))
    case 'pay_order':
      if (args.sharedPaymentToken || args.shared_payment_token || args.paymentCredential || args.token) {
        throw new PayvoraError('FEATURE_NOT_AVAILABLE', {}, 'MCP pay_order accepts Checkout only')
      }
      return payvora.orders.payCheckout({ orderId: args.orderId, accessToken: args.accessToken, successUrl: args.successUrl, cancelUrl: args.cancelUrl, idempotencyKey: args.idempotencyKey })
    case 'get_result': {
      const order = await payvora.orders.get({ orderId: args.orderId, accessToken: args.accessToken })
      if (order.fulfillmentStatus !== 'succeeded') throw new PayvoraError('RESULT_NOT_READY', { fulfillmentStatus: order.fulfillmentStatus })
      return { orderId: order.id, result: order.result }
    }
    case 'request_refund':
      return payvora.orders.requestRefund({ orderId: args.orderId, accessToken: args.accessToken, reason: args.reason })
    default:
      return { code: 'FEATURE_NOT_AVAILABLE', message: `Unknown tool ${name}` }
  }
}
