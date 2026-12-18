export const FEATURE_IDS = [
  'catalog',
  'credits',
  'credit-reservations',
  'credit-debt',
  'subscriptions',
  'auto-top-up',
  'metered-overage',
  'account-purchases',
  'discounts',
  'guest-orders',
  'agent-payments',
  'custom-contracts',
  'trials',
  'catalog-versions',
  'vouchers',
  'credit-drips',
  'addons',
  'seats',
] as const

export type FeatureId = (typeof FEATURE_IDS)[number]

export type ActivationPolicy =
  | 'none'
  | 'grant-on-next-renewal'
  | 'publish-current-catalog'
  | 'sync-configured-prices'

export interface FeatureActivation {
  policy: ActivationPolicy
  summary: string
}

export interface FeatureDefinition {
  id: FeatureId
  summary: string
  requires: { all: readonly FeatureId[]; any: readonly FeatureId[] }
  tables: readonly string[]
  routes: readonly string[]
  webhookEvents: readonly string[]
  tasks: readonly string[]
  config: readonly string[]
  env: readonly string[]
  capabilities: readonly string[]
  activation: FeatureActivation
  liveState: string
  docs: string
}

export interface CoreDefinition {
  id: 'core'
  alwaysOn: true
  summary: string
  tables: readonly string[]
  routes: readonly string[]
  webhookEvents: readonly string[]
  tasks: readonly string[]
  config: readonly string[]
  env: readonly string[]
  capabilities: readonly string[]
  docs: string
}

export const CORE_FEATURE: CoreDefinition = {
  id: 'core',
  alwaysOn: true,
  summary: 'Accounts, payment logs, webhook inbox, idempotency, audit logs, and outbox. Refunds, disputes, invoice listing, customer tax IDs, and account blocks stay here. Tax stays stripe.tax.',
  tables: [
    'payvora_schema_migrations',
    'payvora_accounts',
    'payvora_payment_logs',
    'payvora_audit_logs',
    'payvora_webhook_inbox',
    'payvora_idempotency',
    'payvora_outbox',
    'payvora_features',
    'payvora_migrations',
  ],
  routes: [
    'GET /health',
    'GET /v1/powered-by',
    'GET /v1/accounts/{accountId}',
    'PATCH /v1/accounts/{accountId}/customer',
    'POST /v1/accounts/{accountId}/transfer-ownership',
    'GET /v1/admin/accounts',
    'GET /v1/admin/payments',
    'GET /v1/admin/audit',
    'GET /v1/admin/outbox/dead-letters',
    'POST /v1/admin/outbox/{id}/replay',
    'POST /v1/admin/accounts/{accountId}/block',
    'POST /v1/admin/accounts/{accountId}/unblock',
    'POST /internal/webhooks/stripe',
    'GET /v1/payment-capabilities',
    'GET /v1/accounts/{accountId}/invoices',
    'GET /v1/accounts/{accountId}/invoices/{invoiceId}',
    'GET /v1/accounts/{accountId}/tax-ids',
    'POST /v1/accounts/{accountId}/tax-ids',
    'DELETE /v1/accounts/{accountId}/tax-ids/{taxId}',
    'POST /v1/admin/refunds',
    'POST /v1/admin/maintenance/prune',
    'GET /llms.txt',
    'GET /openapi.json',
  ],
  webhookEvents: [
    'checkout.session.completed',
    'payment_intent.*',
    'charge.dispute.*',
    'charge.refunded',
  ],
  tasks: [
    'reconcile.unpublished-outbox',
    'reconcile.dead-letter-outbox',
    'reconcile.tax',
    'worker.outbox',
    'worker.prune',
    'outbox.record',
    'outbox.process-batch',
    'outbox.replay',
    'maintenance.prune',
  ],
  config: [
    'storage.databaseUrl',
    'storage.sqlite',
    'currency',
    'autoMigrate',
    'liveAuthorized',
    'publicUsageEndpoint',
    'verifiedChannels',
    'now',
    'lock',
    'reportingCurrency',
    'fxRateProvider',
    'webhookVerifier',
    'retention.webhookInboxDays',
    'retention.publishedOutboxDays',
    'retention.batchSize',
    'retention.autoPruneInWorker',
    'stripe.secretKey',
    'stripe.webhookSecret',
    'stripe.businessProfileId',
    'stripe.mode',
    'stripe.channels',
    'stripe.tax.mode',
    'stripe.tax.defaultTaxBehavior',
    'stripe.tax.defaultTaxCode',
    'stripe.tax.billingAddressCollection',
    'stripe.tax.collectTaxIds',
    'stripe.tax.onCalculationError',
    'stripe.fetchImpl',
    'stripe.requestMetadataTag',
    'stripe.apiVersion',
  ],
  env: [
    'PAYVORA_DATABASE_URL',
    'PAYVORA_STRIPE_SECRET_KEY',
    'PAYVORA_STRIPE_WEBHOOK_SECRET',
    'PAYVORA_STRIPE_MODE',
    'PAYVORA_STRIPE_API_VERSION',
    'PAYVORA_STRIPE_BUSINESS_PROFILE_ID',
    'PAYVORA_CHANNELS',
    'PAYVORA_VERIFIED_CHANNELS',
    'PAYVORA_CURRENCY',
    'PAYVORA_LIVE_AUTHORIZED',
    'PAYVORA_PUBLIC_USAGE_ENDPOINT',
    'PAYVORA_PUBLIC_USAGE_VERSION',
    'PAYVORA_TAX_MODE',
    'PAYVORA_TAX_BEHAVIOR',
    'PAYVORA_TAX_CODE',
    'PAYVORA_TAX_ON_ERROR',
    'PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS',
    'PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS',
    'PAYVORA_RETENTION_BATCH_SIZE',
    'PAYVORA_RETENTION_AUTO_PRUNE',
    'PAYVORA_MYSQL_URL',
  ],
  capabilities: [
    'sqliteMetadata',
    'mysqlMetadata',
    'stripeSyncFake',
    'stripeHttpClient',
    'webhookReplay',
    'adminAuditApi',
    'doctor',
    'migrate',
    'migrateStatus',
    'defineService',
    'cliEntrypoint',
    'postgresPlaceholderSql',
    'mysqlSchemaSql',
    'reconcileDryRun',
    'reconcileApply',
    'configValidate',
    'testScenario',
    'recipesCi',
    'openapiRoutes',
    'paymentIntentWebhook',
    'processingRecovery',
    'inspect',
    'initApply',
    'workerRun',
    'adoptionExports',
    'hostRecipes',
    'webhookSignatureRotation',
    'webhookRetry',
    'lockAdapter',
    'accountCustomerSync',
    'concurrentSqlTransactions',
    'domainEvents',
    'transactionalOutbox',
    'outboxRetry',
    'outboxDeadLetter',
    'amountCappedRefund',
    'adminRefund',
    'universalRefunds',
    'disputeCorrelation',
    'disputeWebhook',
    'invoiceListing',
    'reportingFx',
    'automaticTax',
    'customerTaxIds',
    'retentionPruning',
    'computesTax',
    'managedPayments',
    'stripeTestModeSuite',
    'hostedControlPlane',
    'payerWalletIssuance',
    'cryptoPayments',
    'paymentLogJoinKeys',
    'adminAccountOps',
  ],
  docs: 'docs/concepts.md',
}

export const FEATURES = {
  'catalog': {
    id: 'catalog',
    summary: 'Plans, plan prices, credit packages, package prices, one-time prices, and one-time amounts.',
    requires: {
      all: [],
      any: [],
    },
    tables: [
      'payvora_plans',
      'payvora_plan_prices',
      'payvora_credit_packages',
      'payvora_one_time_prices',
      'payvora_credit_package_prices',
      'payvora_one_time_amounts',
    ],
    routes: [
      'GET /v1/plans',
      'GET /v1/credit-packages',
      'GET /v1/one-time-prices',
      'POST /v1/admin/catalog/plans',
      'POST /v1/admin/catalog/plans/{planId}/prices',
      'POST /v1/admin/catalog/plans/{planId}/sync',
      'POST /v1/admin/catalog/plans/{planId}/deactivate',
      'POST /v1/admin/catalog/packages',
      'POST /v1/admin/catalog/packages/{packageId}/prices',
      'POST /v1/admin/catalog/packages/{packageId}/sync',
      'POST /v1/admin/catalog/packages/{packageId}/deactivate',
      'POST /v1/admin/catalog/one-time',
      'POST /v1/admin/catalog/one-time/{offerId}/prices',
      'POST /v1/admin/catalog/one-time/{offerId}/sync',
      'POST /v1/admin/catalog/one-time/{offerId}/deactivate',
      'POST /v1/admin/catalog/sync',
      'POST /v1/admin/catalog/seed',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'planCatalog',
      'oneTimePrices',
      'creditPackages',
      'catalogSyncAll',
      'catalogAdminHttp',
      'starterCatalogSeed',
      'multiCurrencyCatalog',
      'privatePlans',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/checkout.md',
  },
  'credits': {
    id: 'credits',
    summary: 'Credit ledger, credit lots, and credit milestones. Spending-limit columns stay on accounts.',
    requires: {
      all: [],
      any: [],
    },
    tables: [
      'payvora_credit_lots',
      'payvora_credit_milestones',
      'payvora_credit_ledger',
    ],
    routes: [
      'POST /v1/credits/debit',
      'POST /v1/admin/credits/grant',
      'POST /v1/admin/accounts/{accountId}/credits/adjust',
      'GET /v1/accounts/{accountId}/credits/balance',
      'GET /v1/accounts/{accountId}/credits/ledger',
      'PUT /v1/accounts/{accountId}/spending-limit',
      'GET /v1/accounts/{accountId}/spending-limit',
      'GET /v1/admin/accounts/{accountId}/credits/ledger',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.due-credit-lots',
      'worker.credit-lots',
    ],
    config: [
      'blockDebitWhenPastDue',
      'blockDebitWhenPaused',
      'creditThresholdPercents',
      'creditClawback',
    ],
    env: [],
    capabilities: [
      'creditDebit',
      'creditRefund',
      'creditRowLock',
      'creditLots',
      'creditRollover',
      'spendingLimits',
      'creditLedger',
    ],
    activation: {
      policy: 'grant-on-next-renewal',
      summary: 'Grants plan credits to existing subscribers at the next renewal. --grant-now grants the current period immediately.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/credits.md',
  },
  'credit-reservations': {
    id: 'credit-reservations',
    summary: 'Credit reservations.',
    requires: {
      all: ['credits'],
      any: [],
    },
    tables: [
      'payvora_credit_reservations',
    ],
    routes: [
      'POST /v1/accounts/{accountId}/credits/reservations',
      'POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/capture',
      'POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/release',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.due-reservations',
      'worker.reservations',
    ],
    config: [
      'retention.settledReservationsDays',
    ],
    env: [
      'PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS',
    ],
    capabilities: [
      'creditReservations',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Held reservations block disable.',
    docs: 'docs/guides/credits.md',
  },
  'credit-debt': {
    id: 'credit-debt',
    summary: 'No table. Debt columns stay on accounts.',
    requires: {
      all: ['credits'],
      any: [],
    },
    tables: [],
    routes: [
      'POST /v1/admin/accounts/{accountId}/credits/forgive-debt',
    ],
    webhookEvents: [],
    tasks: [],
    config: [
      'allowNegativeCreditBalance',
      'blockDebitWhenInDebt',
    ],
    env: [],
    capabilities: [
      'creditDebtTracking',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Outstanding credit debt blocks disable.',
    docs: 'docs/guides/credits.md',
  },
  'subscriptions': {
    id: 'subscriptions',
    summary: 'Upgrade attempts and the subscription lifecycle. Does not require credits.',
    requires: {
      all: ['catalog'],
      any: [],
    },
    tables: [
      'payvora_upgrade_attempts',
    ],
    routes: [
      'PATCH /v1/accounts/{accountId}/settings',
      'POST /v1/checkout/subscription',
      'POST /v1/portal',
      'POST /v1/subscriptions/change',
      'POST /v1/subscriptions/cancel',
      'POST /v1/subscriptions/reactivate',
      'POST /v1/subscriptions/pause',
      'POST /v1/subscriptions/resume',
      'POST /v1/subscriptions/preview-change',
      'POST /v1/subscriptions/renew-early',
      'POST /v1/subscriptions/save-offer',
      'POST /v1/subscriptions/cancel-scheduled-downgrade',
      'POST /v1/admin/accounts/{accountId}/change-plan',
      'POST /v1/admin/accounts/{accountId}/clear-past-due',
    ],
    webhookEvents: [
      'invoice.paid',
      'invoice.marked_uncollectible',
      'invoice.payment_failed',
      'subscription_schedule.completed',
      'subscription_schedule.released',
      'subscription_schedule.canceled',
      'setup_intent.succeeded',
      'customer.subscription.updated',
      'customer.subscription.deleted',
    ],
    tasks: [
      'reconcile.due-downgrade',
    ],
    config: [],
    env: [],
    capabilities: [
      'subscriptionCheckout',
      'subscriptionUpgrade',
      'scheduledDowngrade',
      'stripeSubscriptionSchedules',
      'billingPortal',
      'billingPortalConfiguration',
      'directSubscriptionCancel',
      'subscriptionPause',
      'subscriptionProration',
      'inlineThreeDSecure',
      'pastDueDunning',
      'saveOffer',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/subscription-lifecycle.md',
  },
  'auto-top-up': {
    id: 'auto-top-up',
    summary: 'Plan top-up prices.',
    requires: {
      all: ['subscriptions', 'credits'],
      any: [],
    },
    tables: [
      'payvora_plan_topup_prices',
    ],
    routes: [
      'POST /v1/credits/debit-with-top-up',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'autoTopUp',
    ],
    activation: {
      policy: 'sync-configured-prices',
      summary: 'Syncs Stripe prices only for plans already configured to use them.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/credits.md',
  },
  'metered-overage': {
    id: 'metered-overage',
    summary: 'Plan overage prices.',
    requires: {
      all: ['subscriptions', 'credits'],
      any: [],
    },
    tables: [
      'payvora_plan_overage_prices',
    ],
    routes: [
      'POST /v1/admin/catalog/plans/{planId}/overage-prices',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'meteredOverage',
      'billingMeters',
      'overagePrices',
    ],
    activation: {
      policy: 'sync-configured-prices',
      summary: 'Syncs Stripe prices or meters only for plans already configured to use them.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/metered-overage.md',
  },
  'account-purchases': {
    id: 'account-purchases',
    summary: 'Purchases. Does not require subscriptions or credits.',
    requires: {
      all: ['catalog'],
      any: [],
    },
    tables: [
      'payvora_purchases',
    ],
    routes: [
      'POST /v1/checkout/credit-package',
      'POST /v1/checkout/one-time',
      'POST /v1/accounts/{accountId}/purchases/credit-package/off-session',
      'POST /v1/accounts/{accountId}/purchases/credit-package',
      'POST /v1/accounts/{accountId}/purchases/subscription',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.recover-purchases',
    ],
    config: [],
    env: [],
    capabilities: [
      'accountPackSpt',
      'accountSubscriptionSpt',
      'offSessionCreditPacks',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/checkout.md',
  },
  'discounts': {
    id: 'discounts',
    summary: 'Discount codes and redemptions.',
    requires: {
      all: ['catalog'],
      any: [],
    },
    tables: [
      'payvora_discount_codes',
      'payvora_discount_redemptions',
    ],
    routes: [
      'POST /v1/discounts/validate',
      'GET /v1/admin/discounts',
      'POST /v1/admin/discounts',
      'POST /v1/admin/discounts/{discountId}/sync',
      'POST /v1/admin/discounts/{discountId}/deactivate',
      'GET /v1/admin/discounts/{discountId}/redemptions',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'discountCodes',
      'discountAdminHttp',
      'discountPolicies',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/discounts-portal.md',
  },
  'guest-orders': {
    id: 'guest-orders',
    summary: 'Services, quotes, orders, payment attempts, and fulfillment jobs.',
    requires: {
      all: ['catalog'],
      any: [],
    },
    tables: [
      'payvora_services',
      'payvora_quotes',
      'payvora_orders',
      'payvora_payment_attempts',
      'payvora_jobs',
    ],
    routes: [
      'GET /v1/services',
      'GET /v1/services/{serviceId}',
      'POST /v1/quotes',
      'POST /v1/orders',
      'GET /v1/orders/{orderId}',
      'GET /v1/orders/{orderId}/result',
      'POST /v1/orders/{orderId}/pay/checkout',
      'POST /v1/orders/{orderId}/refund-request',
      'POST /v1/orders/{orderId}/cancel',
      'GET /v1/orders/{orderId}/receipt',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.stale-attempts',
      'reconcile.recover-attempts',
      'reconcile.expire-stale-attempts',
      'worker.fulfillment',
    ],
    config: [
      'quoteTtlSeconds',
    ],
    env: [
      'PAYVORA_BUYER_BASE_URL',
      'PAYVORA_ORDER_ACCESS_TOKEN',
    ],
    capabilities: [
      'guestQuoteOrder',
      'checkoutFulfillment',
      'asyncFulfillment',
      'staleCheckoutRetry',
      'guestCancel',
      'orderReceipt',
      'guestOneTimeCatalog',
      'jobLease',
      'buyerClient',
      'buyerCli',
      'mcpReadTools',
      'mcpStdio',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Unpaid orders block disable.',
    docs: 'docs/guides/guest-orders.md',
  },
  'agent-payments': {
    id: 'agent-payments',
    summary: 'Challenges. Requires catalog and at least one of guest-orders or account-purchases.',
    requires: {
      all: ['catalog'],
      any: ['guest-orders', 'account-purchases'],
    },
    tables: [
      'payvora_challenges',
    ],
    routes: [
      'POST /v1/orders/{orderId}/pay/spt',
      'POST /v1/orders/{orderId}/pay/mpp',
    ],
    webhookEvents: [],
    tasks: [],
    config: [
      'retention.expiredChallengesDays',
    ],
    env: [
      'PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS',
      'PAYVORA_SPT_TOKEN',
      'PAYVORA_PAYMENT_CREDENTIAL',
    ],
    capabilities: [
      'sptPayment',
      'mppChallenge',
      'channelConflictRecovery',
      'sptVerifyMocked',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/direct-spt.md',
  },
  'custom-contracts': {
    id: 'custom-contracts',
    summary: 'Custom contracts. Manual-plan columns stay on accounts. Private visibility stays a catalog column.',
    requires: {
      all: ['subscriptions'],
      any: [],
    },
    tables: [
      'payvora_custom_contracts',
    ],
    routes: [
      'POST /v1/admin/accounts/{accountId}/custom-contract',
      'POST /v1/admin/accounts/{accountId}/manual-plan',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.due-manual-plans',
      'worker.manual-plans',
    ],
    config: [],
    env: [],
    capabilities: [
      'customContracts',
      'manualPlans',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Active custom contracts block disable.',
    docs: 'docs/guides/private-plans-and-contracts.md',
  },
  'trials': {
    id: 'trials',
    summary: 'Trials and trial signals. Does not require credits.',
    requires: {
      all: ['subscriptions'],
      any: [],
    },
    tables: [
      'payvora_trials',
      'payvora_trial_signals',
    ],
    routes: [
      'GET /v1/trials/current',
      'POST /v1/trials/setup-intent',
      'POST /v1/trials/start',
      'POST /v1/trials/replace-payment-method',
      'POST /v1/trials/switch-plan',
      'POST /v1/trials/convert',
      'POST /v1/trials/cancel',
    ],
    webhookEvents: [
      'customer.subscription.trial_will_end',
      'setup_intent.setup_failed',
    ],
    tasks: [
      'worker.trials',
    ],
    config: [
      'beforeStartTrial',
      'trialFailedCardCap',
    ],
    env: [],
    capabilities: [
      'nativeTrials',
      'setupIntentTrials',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Open trials block disable.',
    docs: 'docs/guides/trials.md',
  },
  'catalog-versions': {
    id: 'catalog-versions',
    summary: 'Catalogs and catalog entries.',
    requires: {
      all: ['catalog', 'subscriptions'],
      any: [],
    },
    tables: [
      'payvora_catalogs',
      'payvora_catalog_entries',
    ],
    routes: [
      'GET /v1/catalog/resolve',
      'POST /v1/admin/catalogs',
      'POST /v1/admin/catalogs/{catalogId}/entries',
      'POST /v1/admin/catalogs/{catalogId}/publish',
      'DELETE /v1/admin/catalogs/{catalogId}',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'versionedCatalogs',
    ],
    activation: {
      policy: 'publish-current-catalog',
      summary: 'Publishes one default catalog from the current prices and binds existing subscribers to their current entries.',
    },
    liveState: 'Nothing blocks disable.',
    docs: 'docs/guides/versioned-catalogs.md',
  },
  'vouchers': {
    id: 'vouchers',
    summary: 'Voucher batches, vouchers, and voucher redemptions.',
    requires: {
      all: ['credits'],
      any: [],
    },
    tables: [
      'payvora_voucher_batches',
      'payvora_vouchers',
      'payvora_voucher_redemptions',
    ],
    routes: [
      'POST /v1/accounts/{accountId}/vouchers/redeem',
      'POST /v1/admin/vouchers/batches',
      'POST /v1/admin/vouchers/batches/{batchId}/disable',
      'POST /v1/admin/vouchers/batches/{batchId}/extend-expiry',
      'POST /v1/admin/vouchers/batches/{batchId}/top-up',
      'POST /v1/admin/vouchers/batches/{batchId}/revoke',
      'POST /v1/admin/vouchers/codes/{codeId}/disable',
      'POST /v1/admin/vouchers/codes/{codeId}/revoke',
    ],
    webhookEvents: [],
    tasks: [
      'reconcile.due-vouchers',
      'worker.vouchers',
    ],
    config: [],
    env: [],
    capabilities: [
      'creditVouchers',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Unexpired voucher grants block disable.',
    docs: 'docs/guides/vouchers.md',
  },
  'credit-drips': {
    id: 'credit-drips',
    summary: 'Credit drips.',
    requires: {
      all: ['credits', 'subscriptions'],
      any: [],
    },
    tables: [
      'payvora_credit_drips',
    ],
    routes: [],
    webhookEvents: [],
    tasks: [
      'reconcile.due-drips',
      'worker.drips',
    ],
    config: [],
    env: [],
    capabilities: [
      'annualMonthlyDrips',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Active credit drips block disable.',
    docs: 'docs/guides/credits.md',
  },
  'addons': {
    id: 'addons',
    summary: 'Add-ons and account add-ons. Does not require credits. A positive creditsPerPeriod is rejected when credits is off.',
    requires: {
      all: ['subscriptions'],
      any: [],
    },
    tables: [
      'payvora_addons',
      'payvora_account_addons',
    ],
    routes: [
      'POST /v1/subscriptions/addons',
      'PATCH /v1/subscriptions/addons/{addonId}',
      'DELETE /v1/subscriptions/addons/{addonId}',
      'GET /v1/admin/addons',
      'POST /v1/admin/addons',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'recurringAddons',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'Attached add-ons block disable.',
    docs: 'docs/guides/subscription-lifecycle.md',
  },
  'seats': {
    id: 'seats',
    summary: 'No table. seat_quantity stays on accounts.',
    requires: {
      all: ['subscriptions'],
      any: [],
    },
    tables: [],
    routes: [
      'POST /v1/subscriptions/seats',
    ],
    webhookEvents: [],
    tasks: [],
    config: [],
    env: [],
    capabilities: [
      'seatSubscriptions',
    ],
    activation: {
      policy: 'none',
      summary: 'This feature has no activation step.',
    },
    liveState: 'A seat quantity above 1 blocks disable.',
    docs: 'docs/guides/subscription-lifecycle.md',
  },
} as const satisfies Record<FeatureId, FeatureDefinition>

export const FEATURE_PRESETS = {
  all: FEATURE_IDS,
  'credits-only': ['credits'],
  saas: ['catalog', 'subscriptions', 'discounts', 'account-purchases'],
  'saas-credits': ['catalog', 'subscriptions', 'discounts', 'account-purchases', 'credits'],
  'paid-api': ['catalog', 'guest-orders', 'agent-payments'],
} as const satisfies Record<string, readonly FeatureId[]>

export type FeaturePresetName = keyof typeof FEATURE_PRESETS

export class FeatureSelectionError extends Error {
  readonly code: 'UNKNOWN_FEATURE' | 'FEATURE_DEPENDENCY_MISSING'

  constructor(code: 'UNKNOWN_FEATURE' | 'FEATURE_DEPENDENCY_MISSING', message: string) {
    super(message)
    this.name = 'FeatureSelectionError'
    this.code = code
  }
}

const PRESET_NAMES = Object.keys(FEATURE_PRESETS) as FeaturePresetName[]

function isPresetName(token: string): token is FeaturePresetName {
  return PRESET_NAMES.includes(token as FeaturePresetName)
}

function isFeatureId(token: string): token is FeatureId {
  return (FEATURE_IDS as readonly string[]).includes(token)
}

function editDistance(left: string, right: string): number {
  const rows: number[][] = []
  for (let row = 0; row <= left.length; row += 1) {
    rows[row] = [row]
  }
  const first = rows[0]
  if (!first) {
    return 0
  }
  for (let column = 0; column <= right.length; column += 1) {
    first[column] = column
  }
  for (let row = 1; row <= left.length; row += 1) {
    const current = rows[row]
    const previous = rows[row - 1]
    if (!current || !previous) {
      continue
    }
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1
      const insert = (current[column - 1] ?? 0) + 1
      const remove = (previous[column] ?? 0) + 1
      const replace = (previous[column - 1] ?? 0) + cost
      current[column] = Math.min(insert, remove, replace)
    }
  }
  return rows[left.length]?.[right.length] ?? left.length
}

function closestName(token: string): string | null {
  const candidates = [...FEATURE_IDS, ...PRESET_NAMES]
  let best: string | null = null
  let bestScore = 4
  for (const candidate of candidates) {
    const score = editDistance(token, candidate)
    if (score < bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function unknownFeature(token: string): FeatureSelectionError {
  const suggestion = closestName(token)
  const hint = suggestion ? ` Did you mean "${suggestion}"?` : ''
  return new FeatureSelectionError(
    'UNKNOWN_FEATURE',
    `Unknown feature "${token}".${hint} Valid features: ${FEATURE_IDS.join(', ')}. Valid presets: ${PRESET_NAMES.join(', ')}.`,
  )
}

function missingRequirement(id: FeatureId, required: FeatureId): FeatureSelectionError {
  return new FeatureSelectionError(
    'FEATURE_DEPENDENCY_MISSING',
    `"${id}" requires "${required}". Set PAYVORA_FEATURES=…,${required},${id} or add '${required}' to features.`,
  )
}

function missingAnyRequirement(id: FeatureId, options: readonly FeatureId[]): FeatureSelectionError {
  const listed = options.map((option) => `"${option}"`).join(' or ')
  const first = options[0]
  if (!first) {
    return missingRequirement(id, id)
  }
  return new FeatureSelectionError(
    'FEATURE_DEPENDENCY_MISSING',
    `"${id}" requires ${listed}. Set PAYVORA_FEATURES=…,${first},${id} or add '${first}' to features.`,
  )
}

export function requirePreset(token: string): FeaturePresetName {
  const name = token.trim()
  if (isPresetName(name)) {
    return name
  }
  throw unknownFeature(name)
}

export function resolveFeatureSelection(input: string | readonly string[]): FeatureId[] {
  const tokens = (typeof input === 'string' ? input.split(',') : [...input])
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
  const selected = new Set<FeatureId>()
  for (const token of tokens) {
    if (isPresetName(token)) {
      for (const id of FEATURE_PRESETS[token]) {
        selected.add(id)
      }
      continue
    }
    if (isFeatureId(token)) {
      selected.add(token)
      continue
    }
    throw unknownFeature(token)
  }
  const ids = FEATURE_IDS.filter((id) => selected.has(id))
  for (const id of ids) {
    const feature = FEATURES[id]
    for (const required of feature.requires.all) {
      if (!selected.has(required)) {
        throw missingRequirement(id, required)
      }
    }
    if (feature.requires.any.length > 0 && !feature.requires.any.some((required) => selected.has(required))) {
      throw missingAnyRequirement(id, feature.requires.any)
    }
  }
  return ids
}
