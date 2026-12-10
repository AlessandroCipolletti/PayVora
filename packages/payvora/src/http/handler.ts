import { isPayvoraError, PayvoraError } from '../errors.js'
import { routeOwner } from '../features/runtime.js'
import { createId } from '../ids.js'
import { libraryMajorVersion, libraryVersion } from '../library-version.js'
import { seedStarterCatalog } from '../server/seed.js'
import type { Payvora } from '../server/payvora.js'

export interface AuthenticatedPrincipal {
  accountId?: string
  isOwner?: boolean
  isAdmin?: boolean
}

export interface PayvoraHandlerOptions {
  payvora: Payvora
  authenticate?: (request: Request) => Promise<AuthenticatedPrincipal | null>
  basePath?: string
}

export function createPayvoraHandler(options: PayvoraHandlerOptions): (request: Request) => Promise<Response> {
  const base = (options.basePath ?? '').replace(/\/$/, '')
  return async (request) => {
    const correlationId = request.headers.get('x-correlation-id') ?? createId('cor')
    try {
      const url = new URL(request.url)
      const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) || '/' : url.pathname
      const body = await readBody(request)
      const response = await route(options, request, path, body)
      response.headers.set('x-correlation-id', correlationId)
      return response
    } catch (error) {
      const payvoraError = isPayvoraError(error) ? error : new PayvoraError('INVALID_INPUT', {}, error instanceof Error ? error.message : 'Request failed')
      return json({ code: payvoraError.code, message: payvoraError.message, retryable: payvoraError.retryable, correlation_id: correlationId, ...payvoraError.details }, payvoraError.httpStatus, correlationId)
    }
  }
}

async function route(options: PayvoraHandlerOptions, request: Request, path: string, body: any): Promise<Response> {
  const { payvora } = options
  const method = request.method.toUpperCase()
  const owner = routeOwner(method, path)
  if (owner && owner !== 'core' && !payvora.config.features.includes(owner)) {
    return json({ message: 'Not found' }, 404)
  }
  if (method === 'GET' && path === '/v1/powered-by') {
    if (!payvora.config.publicUsageEndpoint.enabled) {
      return json({ message: 'Not found' }, 404)
    }
    const versionMode = payvora.config.publicUsageEndpoint.version
    if (versionMode === 'none') {
      return json({ library: 'payvora' })
    }
    return json({ library: 'payvora', version: versionMode === 'exact' ? libraryVersion() : libraryMajorVersion() })
  }
  if (method === 'GET' && path === '/health') {
    const report = await payvora.doctor()
    return json(report, report.ok ? 200 : 503)
  }
  if (method === 'GET' && path === '/v1/plans') return json(await payvora.catalog.listPublicPlans())
  if (method === 'GET' && path === '/v1/catalog/resolve') {
    const params = new URL(request.url).searchParams
    return json(await payvora.catalogs.resolveForAccount({ accountId: params.get('accountId') ?? undefined, cohortCatalogId: params.get('cohortCatalogId') ?? undefined }))
  }
  if (method === 'GET' && path === '/v1/credit-packages') return json(await payvora.catalog.listCreditPackages(true))
  if (method === 'GET' && path === '/v1/one-time-prices') return json(await payvora.catalog.listOneTimePrices(true))
  if (method === 'GET' && path === '/v1/services') return json(await payvora.services.list())
  if (method === 'GET' && path === '/v1/payment-capabilities') return json(payvora.discovery.paymentCapabilities())
  if (method === 'GET' && path === '/llms.txt') return new Response(await payvora.discovery.merchantLlms(), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
  if (method === 'GET' && path === '/openapi.json') return json(payvora.discovery.openapi())
  const service = match(path, '/v1/services/:serviceId')
  if (method === 'GET' && service) {
    const found = await payvora.services.get(service.serviceId)
    if (!found) throw new PayvoraError('SERVICE_NOT_FOUND')
    return json(found)
  }
  if (method === 'POST' && path === '/internal/webhooks/stripe') {
    const signature = request.headers.get('stripe-signature') ?? ''
    return json(await payvora.webhooks.handleRaw(typeof body === 'string' ? body : JSON.stringify(body), signature))
  }
  if (method === 'POST' && path === '/v1/discounts/validate') return json(await payvora.discounts.validate(body))
  if (method === 'POST' && path === '/v1/quotes') return json(await payvora.quotes.create(await quoteInput(options, request, body)), 201)
  if (method === 'POST' && path === '/v1/orders') {
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.orders.create({ quoteId: body.quoteId, idempotencyKey }), 201)
  }

  const orderPay = match(path, '/v1/orders/:orderId/pay/:channel')
  if (method === 'POST' && orderPay) {
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey ?? `pay:${orderPay.orderId}:${orderPay.channel}`
    if (orderPay.channel === 'mpp') return payMpp(payvora, request, orderPay.orderId, body)
    const accessToken = bearer(request)
    if (orderPay.channel === 'checkout') {
      return json(await payvora.orders.payCheckout({ orderId: orderPay.orderId, accessToken, successUrl: body.successUrl, cancelUrl: body.cancelUrl, idempotencyKey }), 201, undefined, true)
    }
    if (orderPay.channel === 'spt') {
      return json(await payvora.orders.paySpt({ orderId: orderPay.orderId, accessToken, sharedPaymentToken: body.shared_payment_token ?? body.sharedPaymentToken, idempotencyKey }), 200, undefined, true)
    }
  }
  const orderResult = match(path, '/v1/orders/:orderId/result')
  if (method === 'GET' && orderResult) {
    const order = await payvora.orders.get({ orderId: orderResult.orderId, accessToken: bearer(request) })
    if (order.fulfillmentStatus !== 'succeeded') throw new PayvoraError('RESULT_NOT_READY', { fulfillmentStatus: order.fulfillmentStatus })
    return json({ orderId: order.id, result: order.result }, 200, undefined, true)
  }
  const orderRefund = match(path, '/v1/orders/:orderId/refund-request')
  if (method === 'POST' && orderRefund) {
    return json(await payvora.orders.requestRefund({ orderId: orderRefund.orderId, accessToken: bearer(request), reason: body.reason, amountMinor: body.amountMinor }), 202, undefined, true)
  }
  const orderCancel = match(path, '/v1/orders/:orderId/cancel')
  if (method === 'POST' && orderCancel) return json(await payvora.orders.cancel({ orderId: orderCancel.orderId, accessToken: bearer(request) }), 200, undefined, true)
  const orderReceipt = match(path, '/v1/orders/:orderId/receipt')
  if (method === 'GET' && orderReceipt) return json(await payvora.orders.receipt({ orderId: orderReceipt.orderId, accessToken: bearer(request) }), 200, undefined, true)
  const order = match(path, '/v1/orders/:orderId')
  if (method === 'GET' && order) return json(publicOrder(await payvora.orders.get({ orderId: order.orderId, accessToken: bearer(request) })), 200, undefined, true)

  if (path.startsWith('/v1/admin')) return adminRoute(options, request, path, body)

  const principal = await requireOwner(options, request, body.accountId)
  const account = match(path, '/v1/accounts/:accountId')
  if (method === 'GET' && account) {
    if (account.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const billing = await payvora.accounts.get(account.accountId)
    if (!billing) throw new PayvoraError('ACCOUNT_NOT_FOUND')
    return json(billing)
  }
  const settings = match(path, '/v1/accounts/:accountId/settings')
  if (method === 'PATCH' && settings) {
    if (settings.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.accounts.updateSettings({
      accountId: settings.accountId,
      ...('autoPurchaseExtraCredits' in body ? { autoPurchaseExtraCredits: Boolean(body.autoPurchaseExtraCredits) } : {}),
      ...('overageEnabled' in body ? { overageEnabled: Boolean(body.overageEnabled) } : {}),
    }))
  }
  const customer = match(path, '/v1/accounts/:accountId/customer')
  if (method === 'PATCH' && customer) {
    if (customer.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.accounts.updateCustomer({ accountId: customer.accountId, email: body.email, name: body.name, metadata: body.metadata }))
  }
  const transfer = match(path, '/v1/accounts/:accountId/transfer-ownership')
  if (method === 'POST' && transfer) {
    if (transfer.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.accounts.transferOwnership({ accountId: transfer.accountId, email: body.email, name: body.name, metadata: body.metadata }))
  }
  const voucherRedeem = match(path, '/v1/accounts/:accountId/vouchers/redeem')
  if (method === 'POST' && voucherRedeem) {
    if (voucherRedeem.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.vouchers.redeem({ accountId: voucherRedeem.accountId, code: body.code, recipientHint: body.recipientHint, idempotencyKey }), 201)
  }
  const reservationCapture = match(path, '/v1/accounts/:accountId/credits/reservations/:reservationId/capture')
  if (method === 'POST' && reservationCapture) {
    if (reservationCapture.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.credits.capture({ reservationId: reservationCapture.reservationId, accountId: reservationCapture.accountId, actualAmount: body.actualAmount, idempotencyKey }))
  }
  const reservationRelease = match(path, '/v1/accounts/:accountId/credits/reservations/:reservationId/release')
  if (method === 'POST' && reservationRelease) {
    if (reservationRelease.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.credits.release({ reservationId: reservationRelease.reservationId, accountId: reservationRelease.accountId, reason: body.reason, idempotencyKey }))
  }
  const reservationCreate = match(path, '/v1/accounts/:accountId/credits/reservations')
  if (method === 'POST' && reservationCreate) {
    if (reservationCreate.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.credits.reserve({ accountId: reservationCreate.accountId, amount: body.amount, reason: body.reason, ttlSeconds: body.ttlSeconds, metadata: body.metadata, idempotencyKey }), 201)
  }
  const creditBalance = match(path, '/v1/accounts/:accountId/credits/balance')
  if (method === 'GET' && creditBalance) {
    if (creditBalance.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.credits.getBalance(creditBalance.accountId))
  }
  const creditLedger = match(path, '/v1/accounts/:accountId/credits/ledger')
  if (method === 'GET' && creditLedger) {
    if (creditLedger.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const params = new URL(request.url).searchParams
    return json(await payvora.credits.listLedger({ accountId: creditLedger.accountId, kind: params.get('kind') ?? undefined, bucket: params.get('bucket') ?? undefined, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined, sourceType: params.get('sourceType') ?? undefined, cursor: params.get('cursor') ?? undefined, limit: params.get('limit') ? Number(params.get('limit')) : undefined }))
  }
  const spendingLimit = match(path, '/v1/accounts/:accountId/spending-limit')
  if (spendingLimit && spendingLimit.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
  if (method === 'PUT' && spendingLimit) return json(await payvora.accounts.setSpendingLimit({ accountId: spendingLimit.accountId, credits: body.credits ?? null, period: body.period }))
  if (method === 'GET' && spendingLimit) return json(await payvora.accounts.getSpendingLimitUsage(spendingLimit.accountId))
  const invoice = match(path, '/v1/accounts/:accountId/invoices/:invoiceId')
  if (method === 'GET' && invoice) {
    if (invoice.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.invoices.get({ accountId: invoice.accountId, invoiceId: invoice.invoiceId }))
  }
  const invoices = match(path, '/v1/accounts/:accountId/invoices')
  if (method === 'GET' && invoices) {
    if (invoices.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const params = new URL(request.url).searchParams
    return json(await payvora.invoices.list({ accountId: invoices.accountId, status: params.get('status') ?? undefined, limit: params.get('limit') ? Number(params.get('limit')) : undefined }))
  }
  const taxId = match(path, '/v1/accounts/:accountId/tax-ids/:taxId')
  if (method === 'DELETE' && taxId) {
    if (taxId.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    return json(await payvora.accounts.deleteTaxId({ accountId: taxId.accountId, taxId: taxId.taxId }))
  }
  const taxIds = match(path, '/v1/accounts/:accountId/tax-ids')
  if (taxIds && taxIds.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
  if (method === 'GET' && taxIds) return json(await payvora.accounts.listTaxIds(taxIds.accountId))
  if (method === 'POST' && taxIds) return json(await payvora.accounts.addTaxId({ accountId: taxIds.accountId, type: body.type, value: body.value }), 201)
  const offSessionPack = match(path, '/v1/accounts/:accountId/purchases/credit-package/off-session')
  if (method === 'POST' && offSessionPack) {
    if (offSessionPack.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.purchases.buyCreditPackageOffSession({ ...body, accountId: principal.accountId, idempotencyKey }))
  }
  const packPurchase = match(path, '/v1/accounts/:accountId/purchases/credit-package')
  if (method === 'POST' && packPurchase) {
    if (packPurchase.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return purchaseResponse(await payvora.purchases.payCreditPackage({ ...body, accountId: principal.accountId, idempotencyKey }))
  }
  const planPurchase = match(path, '/v1/accounts/:accountId/purchases/subscription')
  if (method === 'POST' && planPurchase) {
    if (planPurchase.accountId !== principal.accountId) throw new PayvoraError('NOT_OWNER')
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return purchaseResponse(await payvora.purchases.paySubscription({ ...body, accountId: principal.accountId, idempotencyKey }))
  }
  if (method === 'POST' && path === '/v1/checkout/subscription') return json(await payvora.checkout.createSubscription({ ...body, accountId: principal.accountId, idempotencyKey: request.headers.get('idempotency-key') ?? body.idempotencyKey }), 201)
  if (!principal.accountId) throw new PayvoraError('UNAUTHORIZED')
  if (method === 'POST' && path === '/v1/trials/setup-intent') return json(await payvora.trials.createSetupIntent({ ...body, accountId: principal.accountId }), 201)
  if (method === 'POST' && path === '/v1/trials/start') return json(await payvora.trials.start({ ...body, accountId: principal.accountId }), 201)
  if (method === 'POST' && path === '/v1/trials/replace-payment-method') return json(await payvora.trials.replacePaymentMethod({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/trials/switch-plan') return json(await payvora.trials.switchTargetPlan({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/trials/convert') return json(await payvora.trials.convertNow({ accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/trials/cancel') return json(await payvora.trials.cancel({ accountId: principal.accountId, reason: body.reason }))
  if (method === 'POST' && path === '/v1/checkout/credit-package') return json(await payvora.checkout.createCreditPackage({ ...body, accountId: principal.accountId }), 201)
  if (method === 'POST' && path === '/v1/checkout/one-time') return json(await payvora.checkout.createOneTime({ ...body, accountId: principal.accountId }), 201)
  if (method === 'POST' && path === '/v1/credits/debit') return json(await payvora.credits.tryDebit({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/credits/debit-with-top-up') return json(await payvora.credits.tryDebitWithAutoTopUp({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/portal') return json(await payvora.portal.createSession({ accountId: principal.accountId!, returnUrl: body.returnUrl, configurationId: body.configurationId, features: body.features }))
  if (method === 'POST' && path === '/v1/subscriptions/change') return json(await payvora.subscriptions.change({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/subscriptions/cancel') return json(await payvora.subscriptions.cancel({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/subscriptions/reactivate') return json(await payvora.subscriptions.reactivate({ accountId: principal.accountId! }))
  if (method === 'POST' && path === '/v1/subscriptions/pause') return json(await payvora.subscriptions.pause({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/subscriptions/resume') return json(await payvora.subscriptions.resume({ accountId: principal.accountId! }))
  if (method === 'POST' && path === '/v1/subscriptions/preview-change') return json(await payvora.subscriptions.previewChange({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/subscriptions/renew-early') return json(await payvora.subscriptions.renewEarly({ accountId: principal.accountId! }))
  if (method === 'POST' && path === '/v1/subscriptions/save-offer') return json(await payvora.subscriptions.grantSaveOffer({ ...body, accountId: principal.accountId }))
  if (method === 'POST' && path === '/v1/subscriptions/cancel-scheduled-downgrade') return json(await payvora.subscriptions.cancelScheduledDowngrade(principal.accountId!))
  if (method === 'POST' && path === '/v1/subscriptions/seats') return json(await payvora.subscriptions.updateSeats({ accountId: principal.accountId!, quantity: body.quantity, prorationMode: body.prorationMode }))
  if (method === 'POST' && path === '/v1/subscriptions/addons') return json(await payvora.subscriptions.attachAddon({ accountId: principal.accountId!, addonId: body.addonId, quantity: body.quantity, prorationMode: body.prorationMode }), 201)
  const addonQuantity = match(path, '/v1/subscriptions/addons/:addonId')
  if (method === 'PATCH' && addonQuantity) return json(await payvora.subscriptions.updateAddonQuantity({ accountId: principal.accountId!, addonId: addonQuantity.addonId, quantity: body.quantity, prorationMode: body.prorationMode }))
  if (method === 'DELETE' && addonQuantity) return json(await payvora.subscriptions.detachAddon({ accountId: principal.accountId!, addonId: addonQuantity.addonId, prorationMode: body.prorationMode }))
  throw new PayvoraError('INVALID_INPUT', { path, method }, 'Route not found')
}

async function adminRoute(options: PayvoraHandlerOptions, request: Request, path: string, body: any): Promise<Response> {
  await requireAdmin(options, request)
  const { payvora } = options
  const method = request.method.toUpperCase()
  const page = pageQuery(request)
  if (method === 'GET' && path === '/v1/admin/discounts') return json(await payvora.discounts.list())
  if (method === 'POST' && path === '/v1/admin/catalogs') return json(await payvora.catalogs.createDraft(body), 201)
  const catalogEntries = match(path, '/v1/admin/catalogs/:catalogId/entries')
  if (method === 'POST' && catalogEntries) return json(await payvora.catalogs.upsertEntry(catalogEntries.catalogId, body))
  const catalogPublish = match(path, '/v1/admin/catalogs/:catalogId/publish')
  if (method === 'POST' && catalogPublish) return json(await payvora.catalogs.publish(catalogPublish.catalogId))
  const catalogDraft = match(path, '/v1/admin/catalogs/:catalogId')
  if (method === 'DELETE' && catalogDraft) return json(await payvora.catalogs.deleteDraft(catalogDraft.catalogId))
  if (method === 'POST' && path === '/v1/admin/vouchers/batches') return json(await payvora.admin.vouchers.createBatch(body), 201)
  const voucherDisable = match(path, '/v1/admin/vouchers/batches/:batchId/disable')
  if (method === 'POST' && voucherDisable) return json(await payvora.admin.vouchers.disableBatch(voucherDisable.batchId))
  const voucherExtend = match(path, '/v1/admin/vouchers/batches/:batchId/extend-expiry')
  if (method === 'POST' && voucherExtend) return json(await payvora.admin.vouchers.extendExpiry(voucherExtend.batchId, body.expiresAt))
  const voucherTopUp = match(path, '/v1/admin/vouchers/batches/:batchId/top-up')
  if (method === 'POST' && voucherTopUp) return json(await payvora.admin.vouchers.topUpBatch(voucherTopUp.batchId, body.additionalCredits, { applyRetroactively: body.applyRetroactively }))
  const voucherRevoke = match(path, '/v1/admin/vouchers/batches/:batchId/revoke')
  if (method === 'POST' && voucherRevoke) return json(await payvora.admin.vouchers.revokeBatch(voucherRevoke.batchId))
  const voucherCodeDisable = match(path, '/v1/admin/vouchers/codes/:codeId/disable')
  if (method === 'POST' && voucherCodeDisable) return json(await payvora.admin.vouchers.disableCode(voucherCodeDisable.codeId))
  const voucherCodeRevoke = match(path, '/v1/admin/vouchers/codes/:codeId/revoke')
  if (method === 'POST' && voucherCodeRevoke) return json(await payvora.admin.vouchers.revokeCode(voucherCodeRevoke.codeId))
  if (method === 'POST' && path === '/v1/admin/discounts') return json(await payvora.discounts.upsert(body), 201)
  const sync = match(path, '/v1/admin/discounts/:discountId/sync')
  if (method === 'POST' && sync) return json(await payvora.discounts.sync(sync.discountId))
  const deactivate = match(path, '/v1/admin/discounts/:discountId/deactivate')
  if (method === 'POST' && deactivate) return json(await payvora.discounts.deactivate(deactivate.discountId))
  const redemptions = match(path, '/v1/admin/discounts/:discountId/redemptions')
  if (method === 'GET' && redemptions) return json(await payvora.discounts.listRedemptions(redemptions.discountId, page))
  if (method === 'GET' && path === '/v1/admin/accounts') return json(await payvora.admin.listAccounts(page))
  if (method === 'GET' && path === '/v1/admin/payments') {
    const params = new URL(request.url).searchParams
    return json(await payvora.admin.listPayments({ ...page, accountId: params.get('accountId') ?? undefined, planId: params.get('planId') ?? undefined, packageId: params.get('packageId') ?? undefined, oneTimePriceId: params.get('oneTimePriceId') ?? undefined, type: params.get('type') ?? undefined, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined }))
  }
  if (method === 'GET' && path === '/v1/admin/audit') return json(await payvora.admin.listAudit({ ...page, accountId: new URL(request.url).searchParams.get('accountId') ?? undefined }))
  const adminLedger = match(path, '/v1/admin/accounts/:accountId/credits/ledger')
  if (method === 'GET' && adminLedger) {
    const params = new URL(request.url).searchParams
    return json(await payvora.credits.listLedger({ accountId: adminLedger.accountId, kind: params.get('kind') ?? undefined, bucket: params.get('bucket') ?? undefined, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined, sourceType: params.get('sourceType') ?? undefined, cursor: params.get('cursor') ?? undefined, limit: params.get('limit') ? Number(params.get('limit')) : undefined }))
  }
  if (method === 'GET' && path === '/v1/admin/outbox/dead-letters') return json(await payvora.outbox.listDeadLetters(page))
  const replay = match(path, '/v1/admin/outbox/:id/replay')
  if (method === 'POST' && replay) return json(await payvora.outbox.replay(replay.id))
  if (method === 'POST' && path === '/v1/admin/credits/grant') return json(await payvora.admin.grantCredits(body))
  const customContract = match(path, '/v1/admin/accounts/:accountId/custom-contract')
  if (method === 'POST' && customContract) return json(await payvora.admin.createCustomContract({ ...body, accountId: customContract.accountId }), 201)
  const manualPlan = match(path, '/v1/admin/accounts/:accountId/manual-plan')
  if (method === 'POST' && manualPlan) {
    if (body.credits == null) return json(await payvora.admin.updateManualPlanExpiry({ accountId: manualPlan.accountId, expiresAt: body.expiresAt }))
    return json(await payvora.admin.assignManualPlan({ ...body, accountId: manualPlan.accountId }), 201)
  }
  const changePlan = match(path, '/v1/admin/accounts/:accountId/change-plan')
  if (method === 'POST' && changePlan) return json(await payvora.admin.changePlan({ ...body, accountId: changePlan.accountId }))
  const adjustCredits = match(path, '/v1/admin/accounts/:accountId/credits/adjust')
  if (method === 'POST' && adjustCredits) return json(await payvora.admin.adjustCredits({ ...body, accountId: adjustCredits.accountId }))
  const forgiveDebt = match(path, '/v1/admin/accounts/:accountId/credits/forgive-debt')
  if (method === 'POST' && forgiveDebt) {
    const idempotencyKey = request.headers.get('idempotency-key') ?? body.idempotencyKey
    if (!idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'Idempotency-Key' })
    return json(await payvora.admin.forgiveCreditDebt({ accountId: forgiveDebt.accountId, amount: body.amount, reason: body.reason, idempotencyKey }))
  }
  const clearPastDue = match(path, '/v1/admin/accounts/:accountId/clear-past-due')
  if (method === 'POST' && clearPastDue) return json(await payvora.admin.clearPastDue({ accountId: clearPastDue.accountId, reason: body.reason }))
  const unblock = match(path, '/v1/admin/accounts/:accountId/unblock')
  if (method === 'POST' && unblock) return json(await payvora.admin.unblockAccount({ accountId: unblock.accountId, reason: body.reason }))
  const block = match(path, '/v1/admin/accounts/:accountId/block')
  if (method === 'POST' && block) return json(await payvora.admin.blockAccount({ ...body, accountId: block.accountId }))
  if (method === 'POST' && path === '/v1/admin/refunds') return json(await payvora.admin.refund(body))
  if (method === 'POST' && path === '/v1/admin/maintenance/prune') return json(await payvora.admin.prune({ dryRun: body.dryRun === true }))
  if (method === 'GET' && path === '/v1/admin/addons') return json(await payvora.catalog.listAddons())
  if (method === 'POST' && path === '/v1/admin/addons') return json(await payvora.catalog.upsertAddon(body), 201)
  if (method === 'POST' && path === '/v1/admin/catalog/plans') return json(await payvora.catalog.upsertPlan(body), 201)
  const planOverage = match(path, '/v1/admin/catalog/plans/:planId/overage-prices')
  if (method === 'POST' && planOverage) return json(await payvora.catalog.upsertPlanOveragePrice({ ...body, planId: planOverage.planId }), 201)
  const planPrice = match(path, '/v1/admin/catalog/plans/:planId/prices')
  if (method === 'POST' && planPrice) return json(await payvora.catalog.upsertPlanPrice({ ...body, planId: planPrice.planId }), 201)
  const planSync = match(path, '/v1/admin/catalog/plans/:planId/sync')
  if (method === 'POST' && planSync) return json(await payvora.catalog.syncPlan(planSync.planId))
  const planOff = match(path, '/v1/admin/catalog/plans/:planId/deactivate')
  if (method === 'POST' && planOff) return json(await payvora.catalog.deactivatePlan(planOff.planId))
  if (method === 'POST' && path === '/v1/admin/catalog/packages') return json(await payvora.catalog.upsertCreditPackage(body), 201)
  const packPrice = match(path, '/v1/admin/catalog/packages/:packageId/prices')
  if (method === 'POST' && packPrice) return json(await payvora.catalog.upsertCreditPackagePrice({ ...body, packageId: packPrice.packageId }), 201)
  const packSync = match(path, '/v1/admin/catalog/packages/:packageId/sync')
  if (method === 'POST' && packSync) return json(await payvora.catalog.syncCreditPackage(packSync.packageId))
  const packOff = match(path, '/v1/admin/catalog/packages/:packageId/deactivate')
  if (method === 'POST' && packOff) return json(await payvora.catalog.deactivateCreditPackage(packOff.packageId))
  if (method === 'POST' && path === '/v1/admin/catalog/one-time') return json(await payvora.catalog.upsertOneTimePrice(body), 201)
  const oncePrice = match(path, '/v1/admin/catalog/one-time/:offerId/prices')
  if (method === 'POST' && oncePrice) return json(await payvora.catalog.upsertOneTimeCurrency({ ...body, offerId: oncePrice.offerId }), 201)
  const onceSync = match(path, '/v1/admin/catalog/one-time/:offerId/sync')
  if (method === 'POST' && onceSync) return json(await payvora.catalog.syncOneTimePrice(onceSync.offerId))
  const onceOff = match(path, '/v1/admin/catalog/one-time/:offerId/deactivate')
  if (method === 'POST' && onceOff) return json(await payvora.catalog.deactivateOneTime(onceOff.offerId))
  if (method === 'POST' && path === '/v1/admin/catalog/sync') return json(await payvora.catalog.syncAll())
  if (method === 'POST' && path === '/v1/admin/catalog/seed') return json(await seedStarterCatalog(payvora))
  throw new PayvoraError('INVALID_INPUT', { path, method }, 'Route not found')
}

function pageQuery(request: Request): { q?: string; cursor?: string; limit?: number } {
  const params = new URL(request.url).searchParams
  const limit = params.get('limit')
  return {
    q: params.get('q') ?? undefined,
    cursor: params.get('cursor') ?? undefined,
    limit: limit ? Number(limit) : undefined,
  }
}

async function requireAdmin(options: PayvoraHandlerOptions, request: Request): Promise<AuthenticatedPrincipal> {
  if (!options.authenticate) throw new PayvoraError('UNAUTHORIZED')
  const principal = await options.authenticate(request)
  if (!principal?.isAdmin) throw new PayvoraError('ADMIN_REQUIRED')
  return principal
}

async function requireOwner(options: PayvoraHandlerOptions, request: Request, bodyAccountId?: string): Promise<AuthenticatedPrincipal> {
  if (!options.authenticate) throw new PayvoraError('UNAUTHORIZED')
  const principal = await options.authenticate(request)
  if (!principal?.accountId) throw new PayvoraError('UNAUTHORIZED')
  if (!principal.isOwner && !principal.isAdmin) throw new PayvoraError('NOT_OWNER')
  if (bodyAccountId && bodyAccountId !== principal.accountId && !principal.isAdmin) throw new PayvoraError('NOT_OWNER')
  return principal
}

async function payMpp(payvora: Payvora, request: Request, orderId: string, body: any): Promise<Response> {
  const header = request.headers.get('authorization') ?? ''
  const credential = header.toLowerCase().startsWith('payment ') ? header.slice(8).trim() : body.paymentCredential
  const accessToken = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : (request.headers.get('x-order-access-token') ?? body.accessToken)
  if (!accessToken) throw new PayvoraError('UNAUTHORIZED')
  const result = await payvora.orders.payMpp({ orderId, accessToken, paymentCredential: credential, challengeId: body.challengeId })
  if (result.status === 402) {
    const authenticate = `Payment method="stripe", intent="charge", amount="${result.amountMinor}", currency="${result.currency}", profile="${result.profileId}", challenge="${result.challengeId}"`
    return json(result, 402, undefined, true, { 'www-authenticate': authenticate })
  }
  return json(result, result.status, undefined, true)
}

async function quoteInput(options: PayvoraHandlerOptions, request: Request, body: any) {
  const { accountId: ignored, ...rest } = body ?? {}
  void ignored
  const hasAuth = Boolean(request.headers.get('authorization'))
  if (!hasAuth || !options.authenticate) return rest
  const principal = await options.authenticate(request)
  const accountId = principal?.accountId && (principal.isOwner || principal.isAdmin) ? principal.accountId : undefined
  return { ...rest, accountId }
}

function purchaseResponse(result: any): Response {
  if (result?.status === 402) {
    const authenticate = `Payment method="stripe", intent="charge", amount="${result.amountMinor}", currency="${result.currency}", profile="${result.profileId}", challenge="${result.challengeId}"`
    return json(result, 402, undefined, true, { 'www-authenticate': authenticate })
  }
  return json(result, result?.status === 200 ? 200 : 201, undefined, true)
}

function bearer(request: Request): string {
  const header = request.headers.get('authorization') ?? ''
  if (!header.toLowerCase().startsWith('bearer ')) throw new PayvoraError('UNAUTHORIZED')
  return header.slice(7).trim()
}

function publicOrder(order: any) {
  return { orderId: order.id, paymentStatus: order.paymentStatus, fulfillmentStatus: order.fulfillmentStatus, orderStatus: order.orderStatus, totalMinor: order.totalMinor, subtotalMinor: order.subtotalMinor ?? null, discountMinor: order.discountMinor ?? null, taxMinor: order.taxMinor ?? null, taxBehavior: order.taxBehavior ?? null, taxStatus: order.taxStatus ?? 'unknown', currency: order.currency, result: order.fulfillmentStatus === 'succeeded' ? order.result : null }
}

function match(path: string, pattern: string): Record<string, string> | null {
  const pathParts = path.split('/').filter(Boolean)
  const patternParts = pattern.split('/').filter(Boolean)
  if (pathParts.length !== patternParts.length) return null
  const params: Record<string, string> = {}
  for (let index = 0; index < patternParts.length; index += 1) {
    const part = patternParts[index]!
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(pathParts[index]!)
    else if (part !== pathParts[index]) return null
  }
  return params
}

async function readBody(request: Request): Promise<any> {
  if (request.method === 'GET' || request.method === 'HEAD') return {}
  const text = await request.text()
  if (!text) return {}
  if (request.headers.get('stripe-signature')) return text
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

function json(body: unknown, status = 200, correlationId?: string, noStore = false, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json; charset=utf-8', ...extra }
  if (correlationId) headers['x-correlation-id'] = correlationId
  if (noStore) headers['cache-control'] = 'no-store'
  return new Response(JSON.stringify(body), { status, headers })
}
