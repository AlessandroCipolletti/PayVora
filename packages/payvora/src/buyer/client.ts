import type { BuyerView } from '../features/client.js'
import { buyerInputs } from '../validation/contracts.js'
import { checkInput, checkOutput, jsonValue, type Infer } from '../validation/schema.js'

const text = { kind: 'string' } as const
const hidden = { kind: 'string', secret: true } as const
const whole = { kind: 'integer' } as const

export interface BuyerOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
  features?: string | readonly string[]
}

function buildBuyer(options: BuyerOptions) {
  const base = options.baseUrl.replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const raw = await response.text()
    const parsed = raw ? JSON.parse(raw) : null
    return { status: response.status, headers: response.headers, body: parsed }
  }
  async function checked<T extends { status: number; body: unknown }>(response: Promise<T>): Promise<T> {
    const result = await response
    if (result.status >= 200 && result.status < 300) {
      checkOutput(jsonValue, result.body)
    }
    return result
  }
  return {
    listServices: () => checked(call('GET', '/v1/services')),
    getService: (serviceId: string) => {
      checkInput(text, serviceId, 'serviceId')
      return checked(call('GET', `/v1/services/${encodeURIComponent(serviceId)}`))
    },
    getResult: (orderId: string, accessToken: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      return checked(call('GET', `/v1/orders/${orderId}/result`, undefined, { authorization: `Bearer ${accessToken}` }))
    },
    requestRefund: (orderId: string, accessToken: string, reason?: string, amountMinor?: number) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      if (reason !== undefined) {
        checkInput(text, reason, 'reason')
      }
      if (amountMinor !== undefined) {
        checkInput(whole, amountMinor, 'amountMinor')
      }
      return checked(call('POST', `/v1/orders/${orderId}/refund-request`, { reason, amountMinor }, { authorization: `Bearer ${accessToken}` }))
    },
    paymentCapabilities: () => checked(call('GET', '/v1/payment-capabilities')),
    quote: (input: Infer<typeof buyerInputs.quote>) => {
      checkInput(buyerInputs.quote, input)
      return checked(call('POST', '/v1/quotes', input))
    },
    listPlans: () => checked(call('GET', '/v1/plans')),
    listCreditPackages: () => checked(call('GET', '/v1/credit-packages')),
    listOneTimePrices: () => checked(call('GET', '/v1/one-time-prices')),
    cancel: (orderId: string, accessToken: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      return checked(call('POST', `/v1/orders/${orderId}/cancel`, {}, { authorization: `Bearer ${accessToken}` }))
    },
    receipt: (orderId: string, accessToken: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      return checked(call('GET', `/v1/orders/${orderId}/receipt`, undefined, { authorization: `Bearer ${accessToken}` }))
    },
    getAccount: (accountId: string, accountToken: string) => {
      checkInput(text, accountId, 'accountId')
      checkInput(hidden, accountToken, 'accountToken')
      return checked(call('GET', `/v1/accounts/${encodeURIComponent(accountId)}`, undefined, { authorization: `Bearer ${accountToken}` }))
    },
    payCreditPackage: (accountId: string, accountToken: string, input: Infer<typeof buyerInputs.creditPurchase>, idempotencyKey: string) => {
      checkInput(text, accountId, 'accountId')
      checkInput(hidden, accountToken, 'accountToken')
      checkInput(buyerInputs.creditPurchase, input)
      checkInput(hidden, idempotencyKey, 'idempotencyKey')
      return checked(call('POST', `/v1/accounts/${encodeURIComponent(accountId)}/purchases/credit-package`, input, { authorization: `Bearer ${accountToken}`, 'idempotency-key': idempotencyKey }))
    },
    paySubscription: (accountId: string, accountToken: string, input: Infer<typeof buyerInputs.subscriptionPurchase>, idempotencyKey: string) => {
      checkInput(text, accountId, 'accountId')
      checkInput(hidden, accountToken, 'accountToken')
      checkInput(buyerInputs.subscriptionPurchase, input)
      checkInput(hidden, idempotencyKey, 'idempotencyKey')
      return checked(call('POST', `/v1/accounts/${encodeURIComponent(accountId)}/purchases/subscription`, input, { authorization: `Bearer ${accountToken}`, 'idempotency-key': idempotencyKey }))
    },
    createOrder: (quoteId: string, idempotencyKey: string) => {
      checkInput(text, quoteId, 'quoteId')
      checkInput(hidden, idempotencyKey, 'idempotencyKey')
      return checked(call('POST', '/v1/orders', { quoteId }, { 'idempotency-key': idempotencyKey }))
    },
    getOrder: (orderId: string, accessToken: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      return checked(call('GET', `/v1/orders/${orderId}`, undefined, { authorization: `Bearer ${accessToken}` }))
    },
    payCheckout: (orderId: string, accessToken: string, urls: Infer<typeof buyerInputs.payUrls>, idempotencyKey: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      checkInput(buyerInputs.payUrls, urls)
      checkInput(hidden, idempotencyKey, 'idempotencyKey')
      return checked(call('POST', `/v1/orders/${orderId}/pay/checkout`, urls, { authorization: `Bearer ${accessToken}`, 'idempotency-key': idempotencyKey }))
    },
    paySpt: (orderId: string, accessToken: string, sharedPaymentToken: string, idempotencyKey: string) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      checkInput(hidden, sharedPaymentToken, 'sharedPaymentToken')
      checkInput(hidden, idempotencyKey, 'idempotencyKey')
      return checked(call('POST', `/v1/orders/${orderId}/pay/spt`, { shared_payment_token: sharedPaymentToken }, { authorization: `Bearer ${accessToken}`, 'idempotency-key': idempotencyKey }))
    },
    payMpp: (orderId: string, accessToken: string, input: { credential?: string; challengeId?: string } = {}) => {
      checkInput(text, orderId, 'orderId')
      checkInput(hidden, accessToken, 'accessToken')
      if (input.credential !== undefined) {
        checkInput(hidden, input.credential, 'credential')
      }
      if (input.challengeId !== undefined) {
        checkInput(text, input.challengeId, 'challengeId')
      }
      const headers: Record<string, string> = input.credential
        ? { authorization: `Payment ${input.credential}`, 'x-order-access-token': accessToken }
        : { authorization: `Bearer ${accessToken}` }
      return checked(call('POST', `/v1/orders/${orderId}/pay/mpp`, input.challengeId ? { challengeId: input.challengeId } : {}, headers))
    },
  }
}

export type BuyerApi = ReturnType<typeof buildBuyer>

export function createBuyer<const F extends string | readonly string[] | undefined = undefined>(
  options: Omit<BuyerOptions, 'features'> & { features?: F },
): BuyerView<BuyerApi, F> {
  return buildBuyer(options) as BuyerView<BuyerApi, F>
}
