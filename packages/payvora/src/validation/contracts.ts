import type { Operation } from './guard.js'
import { jsonValue, voidValue, type Schema } from './schema.js'

const str = { kind: 'string' } as const
const secret = { kind: 'string', secret: true } as const
const bool = { kind: 'boolean' } as const
const int = { kind: 'integer' } as const
const num = { kind: 'number' } as const
const json = jsonValue
const empty = voidValue
const fn = { kind: 'function' } as const

function en<const V extends readonly string[]>(...values: V) {
  return { kind: 'enum' as const, values }
}
function nil<S extends Schema>(schema: S) {
  return { kind: 'nullable' as const, schema }
}
function arr<S extends Schema>(items: S) {
  return { kind: 'array' as const, items }
}
function rec<S extends Schema>(values: S) {
  return { kind: 'record' as const, values }
}
type FieldMap<R extends Record<string, Schema>, Required extends boolean> = {
  readonly [K in keyof R]: { readonly schema: R[K]; readonly required: Required }
}
type EmptyFields = Record<never, Schema>
function shape<R extends Record<string, Schema>, O extends Record<string, Schema> = EmptyFields>(
  required: R,
  optional?: O,
  open = false,
): { readonly kind: 'object'; readonly fields: FieldMap<R, true> & FieldMap<O, false>; readonly open: boolean } {
  const fields: Record<string, { schema: Schema; required: boolean }> = {}
  for (const [key, schema] of Object.entries(required)) {
    fields[key] = { schema, required: true }
  }
  for (const [key, schema] of Object.entries(optional ?? {})) {
    fields[key] = { schema, required: false }
  }
  return { kind: 'object', fields: fields as FieldMap<R, true> & FieldMap<O, false>, open }
}
function union<const O extends readonly Schema[]>(...options: O) {
  return { kind: 'union' as const, options }
}
function arg(schema: Schema, output: Schema = json, optional = false): Operation {
  return { args: [{ schema, optional }], output }
}
function none(output: Schema = json): Operation {
  return { args: [], output }
}
function many(args: Operation['args'], output: Schema = json): Operation {
  return { args, output }
}

const taxBehavior = nil(en('inclusive', 'exclusive'))
const looseTax = nil(str)
const proration = en('none', 'stripe_proration', 'unspent_credit_coupon')
const stripeProration = en('none', 'create_prorations', 'always_invoice')
const interval = en('month', 'year')
const wideInterval = en('day', 'week', 'month', 'year')
const channel = en('checkout', 'spt', 'mpp')
const metadata = rec(str)
const page = shape({}, { q: str, cursor: str, limit: int })
const features = shape({}, {
  allowCancel: bool,
  allowPlanSwitch: bool,
  allowPaymentMethodUpdate: bool,
  allowInvoiceHistory: bool,
  allowCustomerUpdate: bool,
})
const rollover = nil(shape({ enabled: bool }, { maxRolloverCredits: nil(int), expiresAfterPeriods: nil(int) }))
const query = shape({}, { accountId: str, q: str, cursor: str, limit: int, planId: str, packageId: str, oneTimePriceId: str, type: str, from: str, to: str })
const stringOrQuery = union(str, query)
const auditQuery = union(str, shape({}, { accountId: str, q: str, cursor: str, limit: int }))

const eventTypes = [
  'subscription.created', 'subscription.renewed', 'subscription.upgraded', 'subscription.downgrade_scheduled', 'subscription.downgraded',
  'subscription.canceled', 'subscription.cancel_scheduled', 'subscription.cancel_reverted', 'subscription.reactivated', 'subscription.paused',
  'subscription.resumed', 'subscription.seats_updated', 'subscription.addon_attached', 'subscription.addon_detached', 'subscription.past_due',
  'subscription.recovered', 'invoice.paid', 'invoice.payment_failed', 'invoice.uncollectible', 'credit.granted', 'credit.debited',
  'credit.refunded', 'credit.expired', 'credit.auto_top_up', 'credit.threshold_crossed', 'credit.reserved', 'credit.captured', 'credit.released',
  'credit.reservation_expired', 'credit.debt_incurred', 'credit.debt_repaid', 'credit.debt_forgiven', 'credit.drip_issued', 'order.paid',
  'order.fulfilled', 'order.failed', 'payment.refunded', 'dispute.created', 'dispute.updated', 'dispute.closed', 'contract.invoice_created',
  'trial.started', 'trial.ending_soon', 'trial.reminder_due', 'trial.converted', 'trial.canceled', 'trial.charge_failed', 'trial.setup_failed',
  'tax.charged_untaxed', 'tax.location_missing', 'voucher.created', 'voucher.redeemed', 'voucher.expired', 'voucher.revoked',
  'voucher.batch_threshold_crossed',
] as const

const planUpsert = shape(
  {
    slug: str,
    name: str,
    creditsPerPeriod: int,
    fullMonthlyListAmountCents: int,
    discountedMonthlyAmountCents: int,
    annualDisplayMonthlyAmountCents: int,
  },
  {
    currency: str,
    displayOrder: int,
    isActive: bool,
    topUpPackCredits: int,
    topUpPackAmountCents: nil(int),
    rolloverPolicy: rollover,
    overageMode: en('none', 'auto_top_up', 'metered'),
    billingThresholdMinor: nil(int),
    visibility: en('public', 'private'),
    annualCreditReleaseMode: en('upfront', 'monthly_drip'),
    creditsScaleWithSeats: bool,
    taxCode: nil(str),
  },
  true,
)

const packUpsert = shape(
  { slug: str, name: str, creditsAmount: int, amountCents: int },
  { currency: str, displayOrder: int, isActive: bool, taxCode: nil(str), taxBehavior: looseTax },
)

const oneTimeUpsert = shape(
  { slug: str, name: str, amountCents: int },
  { currency: str, creditsGranted: int, isActive: bool, taxCode: nil(str), taxBehavior: looseTax },
)

const addonUpsert = shape(
  { slug: str, name: str, amountCents: int, interval },
  {
    description: nil(str),
    creditsPerPeriod: int,
    currency: str,
    intervalCount: int,
    visibility: en('public', 'private'),
    isActive: bool,
    taxCode: nil(str),
    taxBehavior: looseTax,
  },
)

const quote = shape({}, {
  serviceId: str,
  oneTimePriceId: str,
  input: rec(json),
  maxTotalMinor: int,
  currency: str,
  accountId: str,
})

const creditPurchase = shape(
  { packageId: str, channel },
  {
    currency: str,
    successUrl: str,
    cancelUrl: str,
    promotionCode: str,
    sharedPaymentToken: secret,
    paymentCredential: secret,
    challengeId: str,
    userId: str,
  },
)

const subscriptionPurchase = shape(
  { planId: str, billingInterval: interval, channel },
  {
    currency: str,
    successUrl: str,
    cancelUrl: str,
    promotionCode: str,
    sharedPaymentToken: secret,
    paymentCredential: secret,
    challengeId: str,
    userId: str,
  },
)

const entryPrice = shape(
  { currency: str, interval: str, promotionalAmountCents: int, listAmountCents: int },
  { intervalCount: int, taxBehavior: looseTax, stripePriceId: nil(str) },
  true,
)

const entry = shape(
  { planId: str, creditsPerPeriod: int, prices: arr(entryPrice) },
  {
    displayOrder: int,
    visibility: en('public', 'private'),
    overage: nil(shape({ mode: en('none', 'auto_top_up', 'metered') }, {
      billingThresholdMinor: nil(int),
      prices: arr(shape({ currency: str, interval: str, unitAmountMinor: int }, { taxBehavior: looseTax, stripePriceId: nil(str) }, true)),
    }, true)),
    topup: nil(shape({ currency: str, amountCents: int, credits: int }, { taxBehavior: looseTax, stripePriceId: nil(str) }, true)),
    rolloverPolicy: rollover,
    discountRules: nil(shape({ codes: arr(str) })),
    trialConfig: nil(shape({}, { trialPeriodDays: int })),
    annualCreditReleaseMode: en('upfront', 'monthly_drip'),
    taxCode: nil(str),
  },
)

const voucherBatch = shape(
  { name: str, kind: en('shared', 'personal'), creditsAmount: int },
  {
    grantMode: en('credits_only', 'standalone_access_or_credits'),
    expiresAt: nil(str),
    maxRedemptions: int,
    code: str,
    count: int,
    recipientHint: nil(str),
    recipientHints: arr(nil(str)),
    metadata: rec(json),
  },
)

const discountUpsert = shape(
  { code: str, kind: en('percent', 'fixed_amount') },
  {
    usageMode: en('single_global', 'once_per_user'),
    percentOff: num,
    amountOffCents: int,
    currency: str,
    expiresAt: nil(str),
    maxRedemptions: nil(int),
    appliesToSubscription: bool,
    appliesToCreditPackage: bool,
    appliesToOneTime: bool,
    restrictedPlanId: nil(str),
    restrictedPlanIds: arr(str),
    duration: en('once', 'repeating', 'forever'),
    durationInMonths: nil(int),
    policy: en('always', 'first_subscription_only'),
    isActive: bool,
  },
)

const customContract = shape(
  {
    accountId: str,
    name: str,
    creditsPerPeriod: int,
    unitAmountMinor: int,
    currency: str,
    interval: wideInterval,
    collectionMethod: en('checkout', 'send_invoice'),
  },
  {
    intervalCount: int,
    fixedEndDate: str,
    overageUnitAmountMinor: int,
    daysUntilDue: int,
    customFields: arr(shape({ name: str, value: str })),
    sendInvoiceEmail: bool,
    autoConvertToCardOnPay: bool,
    taxBehavior: en('inclusive', 'exclusive'),
    successUrl: str,
    cancelUrl: str,
  },
)

const serviceDefinition = shape({
  id: str,
  version: str,
  description: str,
  inputSchema: shape({}, {}, true),
  pricing: union(
    shape({ type: en('fixed'), amountMinor: int, currency: str }, { taxBehavior, taxCode: str }),
    shape({ type: en('dynamic'), currency: str, quote: fn }, { taxBehavior, taxCode: str }),
  ),
  fulfillment: shape({ mode: en('sync', 'async'), handler: fn }),
})

const checkoutSession = shape(
  { id: str },
  {
    mode: str,
    customer: nil(str),
    subscription: nil(str),
    payment_intent: nil(str),
    metadata,
    amount_subtotal: nil(int),
    amount_total: nil(int),
    total_details: nil(shape({}, { amount_discount: nil(int), amount_tax: nil(int) }, true)),
    currency: nil(str),
    status: str,
  },
  true,
)

const publicOrder = shape({
  orderId: str,
  paymentStatus: str,
  fulfillmentStatus: str,
  orderStatus: str,
  totalMinor: int,
  subtotalMinor: nil(int),
  discountMinor: nil(int),
  taxMinor: nil(int),
  taxBehavior: nil(str),
  taxStatus: str,
  currency: str,
}, { result: nil(json) })

const accountPick = shape({ accountId: str }, { catalogId: nil(str) }, true)
const planPick = shape({ id: str, creditsPerPeriod: int }, {}, true)
const stripeObject = shape({ id: str }, {}, true)
const stripeEvent = shape({ id: str, type: str, data: shape({ object: json }, {}, true) }, { api_version: str }, true)

export const inputs = {
  planUpsert,
  packUpsert,
  oneTimeUpsert,
  addonUpsert,
  quote,
  creditPurchase,
  subscriptionPurchase,
  entry,
  voucherBatch,
  discountUpsert,
  customContract,
  serviceDefinition,
  checkoutSession,
  publicOrder,
  page,
  debit: shape({ accountId: str, amount: int, reason: str, idempotencyKey: str }),
  grant: shape({ accountId: str, amount: int, reason: str, idempotencyKey: str }, { kind: str, metadata: rec(json) }),
  refundCredit: shape({ accountId: str, amount: int, reason: str, idempotencyKey: str }, { originalDebitKey: str }),
  settings: shape({ accountId: str }, { autoPurchaseExtraCredits: bool, overageEnabled: bool }),
  customer: shape({ accountId: str }, { email: str, name: str, metadata }),
  spending: shape({ accountId: str, credits: nil(int) }, { period: en('day', 'week', 'month') }),
  portal: shape({ accountId: str, returnUrl: str }, { configurationId: str, features }),
  orderCreate: shape({ quoteId: str, idempotencyKey: str }),
  orderToken: shape({ orderId: str, accessToken: secret }),
  payCheckout: shape({ orderId: str, accessToken: secret, successUrl: str, cancelUrl: str, idempotencyKey: str }),
  paySpt: shape({ orderId: str, accessToken: secret, sharedPaymentToken: secret, idempotencyKey: str }),
  payMpp: shape({ orderId: str, accessToken: secret }, { paymentCredential: secret, challengeId: str }),
  refundRequest: shape({ orderId: str, accessToken: secret }, { reason: str, amountMinor: int }),
  payUrls: shape({ successUrl: str, cancelUrl: str }),
  ledger: shape({ accountId: str }, { kind: str, bucket: str, from: str, to: str, sourceType: str, cursor: str, limit: int }),
  reserve: shape({ accountId: str, amount: int, reason: str, idempotencyKey: str }, { ttlSeconds: int, metadata: rec(json) }),
  capture: shape({ reservationId: str, idempotencyKey: str }, { accountId: str, actualAmount: int }),
  release: shape({ reservationId: str, idempotencyKey: str }, { accountId: str, reason: str }),
  subscriptionChange: shape(
    { accountId: str, planId: str, billingInterval: interval, intent: en('upgrade', 'downgrade') },
    { successUrl: str, cancelUrl: str, userId: str, currency: str, prorationMode: proration, force: bool },
  ),
  previewChange: shape({ accountId: str, planId: str, interval }, { currency: str, prorationMode: proration }),
  cancelSubscription: shape({ accountId: str, mode: en('at_period_end', 'immediate') }, { invoiceNow: bool, reasonCode: str, customReason: str }),
  pause: shape({ accountId: str, cycles: int }, { cooldownDays: int }),
  seats: shape({ accountId: str, quantity: int }, { prorationMode: proration }),
  addonAttach: shape({ accountId: str, addonId: str }, { quantity: int, prorationMode: proration }),
  addonQuantity: shape({ accountId: str, addonId: str, quantity: int }, { prorationMode: proration }),
  saveOffer: shape({ accountId: str, credits: int, cooldownDays: int, idempotencyKey: str }),
  checkoutSubscription: shape(
    { accountId: str, planId: str, billingInterval: interval, successUrl: str, cancelUrl: str },
    {
      userId: str,
      promotionCode: str,
      allowPromotionCodes: bool,
      idempotencyKey: str,
      currency: str,
      trialPeriodDays: int,
      cohortCatalogId: str,
      quantity: int,
      addons: arr(shape({ addonId: str }, { quantity: int })),
    },
  ),
  checkoutPack: shape(
    { accountId: str, packageId: str, successUrl: str, cancelUrl: str },
    { promotionCode: str, allowPromotionCodes: bool, idempotencyKey: str, currency: str },
  ),
  checkoutOneTime: shape(
    { accountId: str, priceId: str, successUrl: str, cancelUrl: str },
    { promotionCode: str, allowPromotionCodes: bool, idempotencyKey: str, currency: str, userId: str },
  ),
  offSession: shape({ accountId: str, packageId: str, successUrl: str, cancelUrl: str, idempotencyKey: str }, { currency: str }),
  trialSetup: shape(
    { accountId: str, targetPlanId: str, targetInterval: interval },
    { currency: str, requestThreeDSecure: en('automatic', 'challenge'), mandateOptions: rec(json), allowedPaymentMethodTypes: arr(str) },
  ),
  trialStart: shape(
    { accountId: str, setupIntentId: str, trialCredits: int, durationHours: num, targetPlanId: str, targetInterval: interval },
    { stepDownPlanId: str, autoChargeDiscountCode: str },
  ),
  trialReplace: shape({ accountId: str, setupIntentId: str }),
  trialSwitch: shape({ accountId: str, targetPlanId: str, targetInterval: interval }),
  trialCancel: shape({ accountId: str }, { reason: str }),
  discountValidate: shape({ code: str, context: en('subscription', 'credit_package', 'one_time') }, { planId: str, userId: str, accountId: str, currency: str }),
  redeem: shape({ accountId: str, code: str, idempotencyKey: str }, { recipientHint: nil(str) }),
  taxId: shape({ accountId: str, type: str, value: str }),
  invoiceList: shape({ accountId: str }, { status: str, limit: int }),
  invoiceGet: shape({ accountId: str, invoiceId: str }),
  planPrice: shape(
    { planId: str, currency: str, interval: wideInterval, promotionalAmountCents: int, listAmountCents: int },
    { intervalCount: int, taxBehavior: looseTax },
  ),
  overagePrice: shape({ planId: str, currency: str, interval, unitAmountMinor: int }, { taxBehavior: looseTax }),
  topUpPrice: shape({ planId: str, currency: str, amountCents: int }, { credits: int, taxBehavior: looseTax }),
  packPrice: shape({ packageId: str, currency: str, amountCents: int }, { taxBehavior: looseTax }),
  oneTimePrice: shape({ offerId: str, currency: str, amountCents: int }, { creditsGranted: int, taxBehavior: looseTax }),
  draft: shape({ name: str }, { fromCatalogId: str, isOverlay: bool, overlayStartsAt: str, overlayEndsAt: str, metadata: rec(json) }),
  manualPlan: shape({ accountId: str, label: str, credits: int, expiresAt: str, idempotencyKey: str }),
  manualExpiry: shape({ accountId: str, expiresAt: str }),
  adminChange: shape({ accountId: str, planId: str, interval }, { currency: str, prorationMode: proration, promotionCode: str }),
  adjust: shape({ accountId: str, amount: int, mode: en('add', 'remove', 'spend', 'refund'), reason: str, idempotencyKey: str }),
  forgive: shape({ accountId: str, reason: str, idempotencyKey: str }, { amount: int }),
  block: shape({ accountId: str, reason: str }, { cancelSubscriptionImmediately: bool, invoicePendingUsage: bool }),
  reason: shape({ accountId: str, reason: str }),
  adminRefund: shape({}, {
    orderId: str,
    purchaseId: str,
    paymentLogId: str,
    stripeInvoiceId: str,
    paymentIntentId: str,
    amountMinor: int,
    reason: str,
    creditClawback: en('none', 'unspent_bonus_only', 'unspent_full'),
  }),
  paymentQuery: stringOrQuery,
  auditQuery,
  deadLetters: shape({}, { q: str, cursor: str, limit: int }),
  detachAddon: shape({ accountId: str, addonId: str }, { prorationMode: proration }),
  prune: shape({}, { dryRun: bool }),
  topUpBatch: shape({}, { applyRetroactively: bool }),
  extendExpiry: shape({ expiresAt: str }),
  reconcile: shape({}, { dryRun: bool, enableTaxOnExistingSubscriptions: bool }),
  event: shape(
    { type: en(...eventTypes), accountId: nil(str), correlationId: str, data: shape({}, {}, true) },
    { id: str, occurredAt: str },
  ),
}

const payPack = shape(
  { accountId: str, packageId: str, channel, idempotencyKey: str },
  {
    currency: str,
    successUrl: str,
    cancelUrl: str,
    promotionCode: str,
    sharedPaymentToken: secret,
    paymentCredential: secret,
    challengeId: str,
    userId: str,
  },
)

const payPlan = shape(
  { accountId: str, planId: str, billingInterval: interval, channel, idempotencyKey: str },
  {
    currency: str,
    successUrl: str,
    cancelUrl: str,
    promotionCode: str,
    sharedPaymentToken: secret,
    paymentCredential: secret,
    challengeId: str,
    userId: str,
  },
)

const voucherAdmin = {
  createBatch: arg(voucherBatch),
  disableBatch: arg(str),
  disableCode: arg(str),
  extendExpiry: many([{ schema: str }, { schema: str }]),
  topUpBatch: many([{ schema: str }, { schema: int }, { schema: inputs.topUpBatch, optional: true }]),
  revokeBatch: arg(str),
  revokeCode: arg(str),
}

export const publicContracts = {
  catalog: {
    upsertPlan: arg(planUpsert),
    listPlans: none(),
    getPlan: arg(str),
    listPublicPlans: none(),
    syncPlan: arg(str),
    upsertCreditPackage: arg(packUpsert),
    listCreditPackages: arg(bool, json, true),
    syncCreditPackage: arg(str),
    upsertOneTimePrice: arg(oneTimeUpsert),
    listOneTimePrices: arg(bool, json, true),
    syncOneTimePrice: arg(str),
    upsertPlanPrice: arg(inputs.planPrice),
    upsertPlanOveragePrice: arg(inputs.overagePrice),
    listPlanPrices: arg(str),
    upsertPlanTopUp: arg(inputs.topUpPrice),
    upsertCreditPackagePrice: arg(inputs.packPrice),
    listCreditPackagePrices: arg(str),
    upsertOneTimeCurrency: arg(inputs.oneTimePrice),
    upsertAddon: arg(addonUpsert),
    listAddons: arg(bool, json, true),
    syncAddon: arg(str),
    syncAll: none(),
    deactivatePlan: arg(str),
    deactivateCreditPackage: arg(str),
    deactivateOneTime: arg(str),
  },
  catalogs: {
    createDraft: arg(inputs.draft),
    upsertEntry: many([{ schema: str }, { schema: entry }]),
    deleteDraft: arg(str),
    publish: arg(str),
    resolveForAccount: arg(shape({}, { accountId: str, cohortCatalogId: str, now: json }), json, true),
    termsFor: many([
      { schema: accountPick },
      { schema: str },
      { schema: str },
      { schema: str, optional: true },
      { schema: str, optional: true },
    ]),
    metadataFor: arg(shape({}, { catalogId: nil(str), catalogEntryId: nil(str) }, true)),
    perPeriodCredits: many([{ schema: nil(str), optional: true }, { schema: planPick }]),
  },
  accounts: {
    ensure: many([{ schema: str }, { schema: str, optional: true }]),
    get: arg(str),
    updateSettings: arg(inputs.settings),
    updateCustomer: arg(inputs.customer),
    transferOwnership: arg(inputs.customer),
    setSpendingLimit: arg(inputs.spending),
    getSpendingLimitUsage: arg(str),
    expireDueManualPlans: none(),
    listTaxIds: arg(str),
    addTaxId: arg(inputs.taxId),
    deleteTaxId: arg(shape({ accountId: str, taxId: str })),
  },
  portal: { createSession: arg(inputs.portal) },
  credits: {
    grant: arg(inputs.grant),
    tryDebit: arg(inputs.debit),
    refund: arg(inputs.refundCredit),
    getBalance: arg(str),
    listLedger: arg(inputs.ledger),
    expireDueLots: none(),
    reserve: arg(inputs.reserve),
    capture: arg(inputs.capture),
    release: arg(inputs.release),
    expireDueReservations: none(),
    processDueDrips: none(),
    rollPlanLots: arg(str),
    tryDebitWithAutoTopUp: arg(inputs.debit),
  },
  subscriptions: {
    change: arg(inputs.subscriptionChange),
    previewChange: arg(inputs.previewChange),
    cancel: arg(inputs.cancelSubscription),
    reactivate: arg(shape({ accountId: str })),
    pause: arg(inputs.pause),
    resume: arg(shape({ accountId: str })),
    renewEarly: arg(shape({ accountId: str })),
    updateSeats: arg(inputs.seats),
    attachAddon: arg(inputs.addonAttach),
    updateAddonQuantity: arg(inputs.addonQuantity),
    detachAddon: arg(inputs.detachAddon),
    grantSaveOffer: arg(inputs.saveOffer),
    cancelScheduledDowngrade: arg(str),
    applyDueDowngrades: none(),
  },
  checkout: {
    createSubscription: arg(inputs.checkoutSubscription),
    createCreditPackage: arg(inputs.checkoutPack),
    createOneTime: arg(inputs.checkoutOneTime),
  },
  quotes: { create: arg(quote) },
  orders: {
    create: arg(inputs.orderCreate),
    get: arg(inputs.orderToken),
    payCheckout: arg(inputs.payCheckout),
    paySpt: arg(inputs.paySpt),
    payMpp: arg(inputs.payMpp),
    requestRefund: arg(inputs.refundRequest),
    cancel: arg(inputs.orderToken),
    receipt: arg(inputs.orderToken),
  },
  fulfillment: { runOnce: none() },
  purchases: {
    payCreditPackage: arg(payPack),
    buyCreditPackageOffSession: arg(inputs.offSession),
    paySubscription: arg(payPlan),
  },
  admin: {
    listAccounts: arg(page, json, true),
    listPayments: arg(stringOrQuery, json, true),
    listAudit: arg(auditQuery, json, true),
    refund: arg(inputs.adminRefund),
    grantCredits: arg(inputs.grant),
    createCustomContract: arg(customContract),
    assignManualPlan: arg(inputs.manualPlan),
    updateManualPlanExpiry: arg(inputs.manualExpiry),
    changePlan: arg(inputs.adminChange),
    adjustCredits: arg(inputs.adjust),
    clearPastDue: arg(inputs.reason),
    blockAccount: arg(inputs.block),
    unblockAccount: arg(inputs.reason),
    forgiveCreditDebt: arg(inputs.forgive),
    vouchers: voucherAdmin,
    prune: arg(inputs.prune, json, true),
  },
  vouchers: {
    admin: voucherAdmin,
    redeem: arg(inputs.redeem),
    expireDue: none(),
  },
  maintenance: { prune: arg(inputs.prune, json, true) },
  discounts: {
    upsert: arg(discountUpsert),
    list: none(),
    sync: arg(str),
    deactivate: arg(str),
    validate: arg(inputs.discountValidate),
    resolveBestOffer: arg(shape(
      { currency: str, subtotalCents: int, candidates: arr(str) },
      { accountId: str, planId: str, context: en('subscription', 'credit_package', 'one_time'), userId: str },
    )),
    listRedemptions: many([{ schema: str }, { schema: page, optional: true }]),
  },
  invoices: {
    list: arg(inputs.invoiceList),
    get: arg(inputs.invoiceGet),
  },
  trials: {
    getForAccount: arg(str),
    listForAccount: arg(str),
    createSetupIntent: arg(inputs.trialSetup),
    start: arg(inputs.trialStart),
    replacePaymentMethod: arg(inputs.trialReplace),
    switchTargetPlan: arg(inputs.trialSwitch),
    convertNow: arg(shape({ accountId: str })),
    cancel: arg(inputs.trialCancel),
    processDue: arg(shape({}, { reminderLeadHours: num, retryDelaysHours: arr(num) }), json, true),
    completeFromSubscription: arg(stripeObject, empty),
    noteSetupFailed: arg(shape({}, {}, true), empty),
    noteTrialEnding: arg(shape({}, {}, true), empty),
  },
  webhooks: {
    handleRaw: many([{ schema: secret }, { schema: secret }]),
    handleEvent: arg(stripeEvent),
  },
  services: { list: none(), get: arg(str) },
  discovery: { paymentCapabilities: none(), merchantLlms: none(), openapi: none() },
  events: {
    on: many([{ schema: en('*', ...eventTypes) }, { schema: fn }], empty),
    off: many([{ schema: en('*', ...eventTypes) }, { schema: fn }], empty),
  },
  outbox: {
    processBatch: arg(shape({}, { limit: int, leaseMs: int }), json, true),
    listDeadLetters: arg(inputs.deadLetters, json, true),
    replay: arg(str),
  },
  payvora: {
    readyPromise: none(empty),
    migrate: none(),
    close: none(empty),
    registerService: arg(serviceDefinition, empty),
    doctor: none(),
    reconcile: arg(inputs.reconcile),
    recordEvent: arg(inputs.event),
    withEvents: arg(fn, union(json, empty)),
    redactedConfig: none(),
  },
}

const checkoutInput = shape(
  { mode: en('subscription', 'payment'), priceId: str, successUrl: str, cancelUrl: str, metadata, idempotencyKey: str },
  {
    customerId: str,
    quantity: int,
    subscriptionMetadata: metadata,
    promotionCodeId: str,
    allowPromotionCodes: bool,
    automaticTax: bool,
    automaticTaxFallback: bool,
    billingAddressCollection: en('auto', 'required'),
    collectTaxIds: bool,
    additionalPriceId: str,
    meteredPriceId: str,
    billingThresholdMinor: nil(int),
    trialPeriodDays: int,
    additionalLineItems: arr(shape({ priceId: str }, { quantity: int })),
  },
)

export const stripeContracts: Record<string, Operation> = {
  ensureProduct: arg(shape({ name: str }, { existingId: nil(str), metadata, taxCode: str })),
  ensureRecurringPrice: arg(shape(
    { productId: str, unitAmount: int, currency: str, interval: wideInterval, lookupKey: str },
    { intervalCount: int, taxBehavior },
  )),
  ensureOneTimePrice: arg(shape({ productId: str, unitAmount: int, currency: str, lookupKey: str }, { nickname: str, taxBehavior })),
  ensureMeter: arg(shape({ displayName: str, eventName: str }, { existingId: nil(str) })),
  ensureMeteredRecurringPrice: arg(shape(
    { productId: str, unitAmount: int, currency: str, interval: wideInterval, meterId: str, lookupKey: str },
    { intervalCount: int, taxBehavior },
  )),
  recordMeterEvent: arg(shape({ eventName: str, customerId: str, value: num, identifier: str }, { timestamp: int })),
  createSendInvoiceSubscription: arg(shape(
    { customerId: str, priceId: str, daysUntilDue: int, metadata },
    {
      meteredPriceId: str,
      customFields: arr(shape({ name: str, value: str })),
      cancelAt: int,
      billingThresholdMinor: nil(int),
      sendInvoiceEmail: bool,
      automaticTax: bool,
      automaticTaxFallback: bool,
      idempotencyKey: str,
    },
  )),
  chargeSubscriptionAutomatically: arg(shape({ subscriptionId: str, paymentMethodId: str }), empty),
  deactivatePrice: arg(str, empty),
  createCustomer: arg(shape({ accountId: str }, { email: str, name: str })),
  updateCustomer: arg(shape({ customerId: str }, { email: str, name: str })),
  listOpenCheckoutSessions: arg(str),
  listActiveSubscriptions: arg(str),
  createCheckoutSession: arg(checkoutInput),
  expireCheckoutSession: arg(str, empty),
  retrieveCheckoutSession: arg(str, checkoutSession),
  createPortalSession: arg(shape({ customerId: str, returnUrl: str }, { configurationId: str, features })),
  retrieveSubscription: arg(str),
  retrievePrice: arg(str),
  enableSubscriptionAutomaticTax: arg(str),
  retrieveTaxSettings: none(),
  listTaxRegistrations: none(),
  retrieveCustomerTax: arg(str),
  updateSubscription: arg(shape({ subscriptionId: str }, {
    priceId: str,
    cancelAtPeriodEnd: bool,
    billingCycleAnchor: en('now'),
    prorationBehavior: stripeProration,
    metadata,
    creditGrant: en('full', 'none'),
    paymentBehavior: en('error_if_incomplete', 'pending_if_incomplete'),
    pauseCollection: nil(shape({ behavior: en('void'), resumesAt: int })),
    couponId: str,
    meteredPriceId: str,
    billingThresholdMinor: nil(int),
    quantity: int,
  })),
  addSubscriptionItem: arg(shape({ subscriptionId: str, priceId: str, quantity: int }, { prorationBehavior: stripeProration })),
  updateSubscriptionItem: arg(shape({ itemId: str, quantity: int }, { prorationBehavior: stripeProration })),
  deleteSubscriptionItem: arg(shape({ itemId: str }, { prorationBehavior: stripeProration })),
  cancelSubscription: arg(shape({ subscriptionId: str }, { invoiceNow: bool })),
  previewUpcomingInvoice: arg(shape({ subscriptionId: str, priceId: str }, { prorationBehavior: stripeProration, billingCycleAnchor: en('now') })),
  voidOpenInvoices: arg(str),
  listPastDueSubscriptions: arg(str),
  payLatestOpenInvoice: arg(shape({ customerId: str, subscriptionId: str })),
  payOffSession: arg(shape(
    { customerId: str, priceId: str, quantity: int, metadata, idempotencyKey: str },
    { automaticTax: bool, automaticTaxFallback: bool },
  )),
  createCoupon: arg(shape({ duration: en('once', 'repeating', 'forever') }, { percentOff: num, amountOffCents: int, currency: str, durationInMonths: int })),
  createPromotionCode: arg(shape({ couponId: str, code: str })),
  deactivatePromotionCode: arg(str, empty),
  createSubscriptionSchedule: arg(shape({ subscriptionId: str, currentPriceId: str, nextPriceId: str, currentPeriodEnd: int })),
  releaseSubscriptionSchedule: arg(str, empty),
  verifySpt: arg(secret),
  retrievePaymentIntent: arg(str),
  confirmSptPayment: arg(shape({ token: secret, amount: int, currency: str, idempotencyKey: str, metadata })),
  refundPayment: arg(shape({ idempotencyKey: str }, { paymentIntentId: str, chargeId: str, amount: int, reason: str })),
  createCreditNote: arg(shape({ invoiceId: str, refundId: str, amount: int })),
  createSubscriptionFromCharge: arg(shape({ customerId: str, priceId: str, metadata }, { trialEnd: int, automaticTax: bool, automaticTaxFallback: bool, idempotencyKey: str })),
  listInvoices: arg(shape({ customerId: str }, { status: str, limit: int })),
  retrieveInvoice: arg(str),
  listTaxIds: arg(str),
  createTaxId: arg(shape({ customerId: str, type: str, value: str })),
  deleteTaxId: arg(shape({ customerId: str, taxId: str }), empty),
  createSetupIntent: arg(shape({ customerId: str, metadata }, { requestThreeDSecure: en('automatic', 'challenge'), mandateOptions: rec(json), allowedPaymentMethodTypes: arr(str) })),
  retrieveSetupIntent: arg(str),
  cancelSetupIntent: arg(str, empty),
  retrievePaymentMethod: arg(str),
  createSubscriptionOffSession: arg(shape(
    { customerId: str, priceId: str, paymentMethodId: str, metadata, offSession: bool, idempotencyKey: str },
    { promotionCodeId: str, automaticTax: bool, automaticTaxFallback: bool },
  )),
  listWebhookEndpoints: none(),
}

export const purchaseInputs = { creditPackage: payPack, subscription: payPlan }

export const buyerInputs = {
  creditPurchase,
  subscriptionPurchase,
  quote,
  get payUrls() {
    return inputs.payUrls
  },
}
