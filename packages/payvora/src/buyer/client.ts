export interface BuyerOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
}

export function createBuyer(options: BuyerOptions) {
  const base = options.baseUrl.replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    const parsed = text ? JSON.parse(text) : null
    return { status: response.status, headers: response.headers, body: parsed }
  }
  return {
    listServices: () => call('GET', '/v1/services'),
    getService: (serviceId: string) => call('GET', `/v1/services/${encodeURIComponent(serviceId)}`),
    getResult: (orderId: string, accessToken: string) => call('GET', `/v1/orders/${orderId}/result`, undefined, { authorization: `Bearer ${accessToken}` }),
    requestRefund: (orderId: string, accessToken: string, reason?: string) => call('POST', `/v1/orders/${orderId}/refund-request`, reason ? { reason } : {}, { authorization: `Bearer ${accessToken}` }),
    paymentCapabilities: () => call('GET', '/v1/payment-capabilities'),
    quote: (input: { serviceId: string; input: Record<string, unknown>; maxTotalMinor?: number }) => call('POST', '/v1/quotes', input),
    createOrder: (quoteId: string, idempotencyKey: string) => call('POST', '/v1/orders', { quoteId }, { 'idempotency-key': idempotencyKey }),
    getOrder: (orderId: string, accessToken: string) => call('GET', `/v1/orders/${orderId}`, undefined, { authorization: `Bearer ${accessToken}` }),
    payCheckout: (orderId: string, accessToken: string, urls: { successUrl: string; cancelUrl: string }, idempotencyKey: string) =>
      call('POST', `/v1/orders/${orderId}/pay/checkout`, urls, { authorization: `Bearer ${accessToken}`, 'idempotency-key': idempotencyKey }),
    paySpt: (orderId: string, accessToken: string, sharedPaymentToken: string, idempotencyKey: string) =>
      call('POST', `/v1/orders/${orderId}/pay/spt`, { shared_payment_token: sharedPaymentToken }, { authorization: `Bearer ${accessToken}`, 'idempotency-key': idempotencyKey }),
    payMpp: (orderId: string, accessToken: string, input: { credential?: string; challengeId?: string } = {}) => {
      const headers: Record<string, string> = input.credential
        ? { authorization: `Payment ${input.credential}`, 'x-order-access-token': accessToken }
        : { authorization: `Bearer ${accessToken}` }
      return call('POST', `/v1/orders/${orderId}/pay/mpp`, input.challengeId ? { challengeId: input.challengeId } : {}, headers)
    },
  }
}
