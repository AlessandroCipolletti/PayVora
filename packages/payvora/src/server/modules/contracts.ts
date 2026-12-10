import { effectiveTaxBehavior, effectiveTaxCode } from '../../config.js'
import { PayvoraError } from '../../errors.js'
import { hasFeature, requireFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'
import { taxedCheckout, taxedSendInvoice } from './tax-charge.js'

type Interval = 'day' | 'week' | 'month' | 'year'

export interface CustomContractInput {
  accountId: string
  name: string
  creditsPerPeriod: number
  unitAmountMinor: number
  currency: string
  interval: Interval
  intervalCount?: number
  fixedEndDate?: string
  overageUnitAmountMinor?: number
  collectionMethod: 'checkout' | 'send_invoice'
  daysUntilDue?: number
  customFields?: Array<{ name: string; value: string }>
  sendInvoiceEmail?: boolean
  autoConvertToCardOnPay?: boolean
  taxBehavior?: 'inclusive' | 'exclusive'
  successUrl?: string
  cancelUrl?: string
}

export async function createCustomContract(host: ModuleHost, input: CustomContractInput) {
  const store = await host.use()
  const stripe = host.requireStripe()
  const account = await store.ensureAccount(input.accountId)
  if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
  if (!input.name) throw new PayvoraError('INVALID_INPUT', { field: 'name' })
  if (!Number.isSafeInteger(input.creditsPerPeriod) || input.creditsPerPeriod < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.creditsPerPeriod })
  if (hasFeature(host, 'credits')) {
    if (input.creditsPerPeriod <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.creditsPerPeriod })
  } else if (input.creditsPerPeriod > 0) {
    requireFeature(host, 'credits')
  }
  if (!Number.isSafeInteger(input.unitAmountMinor) || input.unitAmountMinor <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.unitAmountMinor })
  if (input.interval !== 'day' && input.interval !== 'week' && input.interval !== 'month' && input.interval !== 'year') throw new PayvoraError('INVALID_INPUT', { field: 'interval' })
  if (input.taxBehavior !== undefined && input.taxBehavior !== 'inclusive' && input.taxBehavior !== 'exclusive') throw new PayvoraError('INVALID_INPUT', { field: 'taxBehavior' })
  const intervalCount = input.intervalCount ?? 1
  if (!Number.isInteger(intervalCount) || intervalCount < 1 || intervalCount > 365) throw new PayvoraError('INVALID_INPUT', { field: 'intervalCount' })
  if (input.collectionMethod !== 'checkout' && input.collectionMethod !== 'send_invoice') throw new PayvoraError('INVALID_INPUT', { field: 'collectionMethod' })
  const fields = input.customFields ?? []
  if (fields.length > 4) throw new PayvoraError('INVALID_INPUT', { field: 'customFields' })
  for (const field of fields) {
    if (!field.name || !field.value || field.name.length > 40 || field.value.length > 140) throw new PayvoraError('INVALID_INPUT', { field: 'customFields' })
  }
  let daysUntilDue: number | null = null
  if (input.collectionMethod === 'send_invoice') {
    daysUntilDue = input.daysUntilDue ?? 30
    if (!Number.isInteger(daysUntilDue) || daysUntilDue < 1 || daysUntilDue > 365) throw new PayvoraError('INVALID_INPUT', { field: 'daysUntilDue' })
  }
  if (input.overageUnitAmountMinor != null && (!Number.isSafeInteger(input.overageUnitAmountMinor) || input.overageUnitAmountMinor <= 0)) {
    throw new PayvoraError('INVALID_AMOUNT', { amount: input.overageUnitAmountMinor })
  }
  const currency = input.currency.toLowerCase()
  if (account.stripeSubscriptionId && (account.status === 'active' || account.status === 'past_due' || account.status === 'trialing')) {
    const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
    const priceId = subscription.items.data[0]?.price.id
    const current = priceId ? await store.findPlanPriceByStripePriceId(priceId) : null
    if (current && current.currency !== currency) throw new PayvoraError('CURRENCY_MISMATCH', { currency, current: current.currency })
  }
  let cancelAt: number | undefined
  if (input.fixedEndDate) {
    const end = Date.parse(input.fixedEndDate)
    if (!Number.isFinite(end) || end <= host.config.now().getTime()) throw new PayvoraError('INVALID_INPUT', { field: 'fixedEndDate' })
    cancelAt = Math.floor(end / 1000)
  }
  const contractId = await store.insertCustomContract({
    accountId: account.accountId,
    planId: null,
    name: input.name,
    creditsPerPeriod: input.creditsPerPeriod,
    unitAmountMinor: input.unitAmountMinor,
    currency,
    interval: input.interval,
    intervalCount,
    fixedEndDate: input.fixedEndDate ?? null,
    overageUnitAmountMinor: input.overageUnitAmountMinor ?? null,
    collectionMethod: input.collectionMethod,
    daysUntilDue,
    customFields: fields,
    sendInvoiceEmail: Boolean(input.sendInvoiceEmail),
    autoConvertToCard: Boolean(input.autoConvertToCardOnPay),
  })
  const plan = await host.catalog.upsertPlan({
    slug: `contract-${contractId.slice(-12).toLowerCase()}`,
    name: input.name,
    creditsPerPeriod: input.creditsPerPeriod,
    fullMonthlyListAmountCents: input.unitAmountMinor,
    discountedMonthlyAmountCents: input.unitAmountMinor,
    annualDisplayMonthlyAmountCents: input.unitAmountMinor,
    currency,
    isActive: true,
    visibility: 'private',
    overageMode: input.overageUnitAmountMinor ? 'metered' : 'none',
  })
  const behavior = effectiveTaxBehavior(host.config.stripe.tax, input.taxBehavior)
  const product = await stripe.ensureProduct({ name: 'Payvora custom contracts', existingId: await store.findCustomProductId(), metadata: { kind: 'custom_contract' }, taxCode: effectiveTaxCode(host.config.stripe.tax) })
  const price = await stripe.ensureRecurringPrice({
    productId: product.id,
    unitAmount: input.unitAmountMinor,
    currency,
    interval: input.interval,
    intervalCount,
    lookupKey: `contract:${contractId}:${currency}:${input.interval}:${intervalCount}:${input.unitAmountMinor}`,
    taxBehavior: behavior,
  })
  let meteredPriceId: string | undefined
  if (input.overageUnitAmountMinor) {
    const eventName = `payvora_contract_${contractId.slice(-12).toLowerCase()}_overage`
    const meter = await stripe.ensureMeter({ displayName: `${input.name} overage`, eventName })
    await store.markPlanMeter(plan.id, meter.id, eventName)
    const metered = await stripe.ensureMeteredRecurringPrice({
      productId: product.id,
      unitAmount: input.overageUnitAmountMinor,
      currency,
      interval: input.interval,
      intervalCount,
      meterId: meter.id,
      lookupKey: `contract:${contractId}:overage:${input.overageUnitAmountMinor}`,
      taxBehavior: behavior,
    })
    meteredPriceId = metered.id
  }
  const customerId = account.stripeCustomerId ?? (await stripe.createCustomer({ accountId: account.accountId, email: account.email ?? undefined, name: account.name ?? undefined })).id
  if (!account.stripeCustomerId) await store.updateAccount(account.accountId, { stripeCustomerId: customerId })
  const metadata = {
    kind: 'custom_contract',
    accountId: account.accountId,
    planId: plan.id,
    payvora_contract_id: contractId,
    billingInterval: input.interval,
    creditsPerPeriod: String(input.creditsPerPeriod),
    collectionMethod: input.collectionMethod,
    overage: meteredPriceId ? '1' : '0',
    autoConvert: input.autoConvertToCardOnPay ? '1' : '0',
  }
  let url = ''
  let stripeInvoiceId: string | null = null
  let stripeSubscriptionId: string | null = null
  if (input.collectionMethod === 'checkout') {
    if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
    const session = await taxedCheckout(host, {
      mode: 'subscription',
      customerId,
      priceId: price.id,
      additionalPriceId: meteredPriceId,
      billingThresholdMinor: null,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      metadata,
      subscriptionMetadata: metadata,
      idempotencyKey: `contract:${contractId}`,
    })
    url = session.url
    await store.updateCustomContract(contractId, { planId: plan.id, stripeProductId: product.id, stripePriceId: price.id, stripeMeteredPriceId: meteredPriceId ?? null, checkoutUrl: url, taxBehavior: input.taxBehavior ?? null })
  } else {
    const created = await taxedSendInvoice(host, {
      customerId,
      priceId: price.id,
      meteredPriceId,
      daysUntilDue: daysUntilDue ?? 30,
      customFields: fields,
      cancelAt,
      metadata,
      sendInvoiceEmail: Boolean(input.sendInvoiceEmail),
      accountId: account.accountId,
      path: 'send_invoice',
      amountMinor: input.unitAmountMinor,
      idempotencyKey: `contract:${contractId}`,
    })
    url = created.hostedInvoiceUrl
    stripeInvoiceId = created.invoiceId
    stripeSubscriptionId = created.subscriptionId
    await store.updateCustomContract(contractId, {
      planId: plan.id,
      stripeProductId: product.id,
      stripePriceId: price.id,
      stripeMeteredPriceId: meteredPriceId ?? null,
      stripeSubscriptionId,
      stripeInvoiceId,
      hostedInvoiceUrl: url,
    })
  }
  await host.withEvents(() => store.transaction(async () => {
    await host.recordEvent({
      type: 'contract.invoice_created',
      accountId: account.accountId,
      correlationId: contractId,
      data: { contractId, url, collectionMethod: input.collectionMethod },
    })
  }))
  return { contract: await store.getCustomContract(contractId), url }
}
