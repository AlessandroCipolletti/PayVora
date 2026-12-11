# Feature map

This is a coupling map for a later feature selector. Behavior is unchanged. Nothing in this file turns a feature off.

Tax is `stripe.tax` on the core configuration. Payvora does not compute tax. Tax is not a selectable feature. Refunds, disputes, invoice listing, customer tax IDs, and account blocks stay core.

Core is always on. It owns accounts, payment logs, the webhook inbox, idempotency, audit logs, and the outbox. Selectable features own the tables below. Columns that stay on `payvora_accounts` keep that table core and name their feature in the column list.

No selectable feature requires another feature that requires it back. Where two features read each other, the later step skips the optional read or rejects the call. It does not add a requirement that would cycle. `agent-payments` requires `catalog` and at least one of `guest-orders` or `account-purchases`. That is a one-way requirement.

The same facts are in [feature-map.json](feature-map.json).

## Selectable features

| Feature | Requires | Owns |
| --- | --- | --- |
| catalog | nothing | Plans, plan prices, credit packages, package prices, one-time prices, and one-time amounts. |
| credits | nothing | Credit ledger, credit lots, and credit milestones. Spending-limit columns stay on accounts. |
| credit-reservations | all of credits | Credit reservations. |
| credit-debt | all of credits | No table. Debt columns stay on accounts. |
| subscriptions | all of catalog | Upgrade attempts and the subscription lifecycle. Does not require credits. |
| auto-top-up | all of subscriptions, credits | Plan top-up prices. |
| metered-overage | all of subscriptions, credits | Plan overage prices. |
| account-purchases | all of catalog | Purchases. Does not require subscriptions or credits. |
| discounts | all of catalog | Discount codes and redemptions. |
| guest-orders | all of catalog | Services, quotes, orders, payment attempts, and fulfillment jobs. |
| agent-payments | all of catalog; one of guest-orders, account-purchases | Challenges. Requires catalog and at least one of guest-orders or account-purchases. |
| custom-contracts | all of subscriptions | Custom contracts. Manual-plan columns stay on accounts. Private visibility stays a catalog column. |
| trials | all of subscriptions | Trials and trial signals. Does not require credits. |
| catalog-versions | all of catalog, subscriptions | Catalogs and catalog entries. |
| vouchers | all of credits | Voucher batches, vouchers, and voucher redemptions. |
| credit-drips | all of credits, subscriptions | Credit drips. |
| addons | all of subscriptions | Add-ons and account add-ons. Does not require credits. A positive creditsPerPeriod is rejected when credits is off. |
| seats | all of subscriptions | No table. seat_quantity stays on accounts. |

## Tables

| Table | Owner |
| --- | --- |
| payvora_schema_migrations | core |
| payvora_plans | catalog |
| payvora_plan_prices | catalog |
| payvora_plan_overage_prices | metered-overage |
| payvora_custom_contracts | custom-contracts |
| payvora_credit_packages | catalog |
| payvora_one_time_prices | catalog |
| payvora_accounts | core |
| payvora_upgrade_attempts | subscriptions |
| payvora_credit_lots | credits |
| payvora_credit_milestones | credits |
| payvora_credit_ledger | credits |
| payvora_payment_logs | core |
| payvora_audit_logs | core |
| payvora_webhook_inbox | core |
| payvora_discount_codes | discounts |
| payvora_discount_redemptions | discounts |
| payvora_idempotency | core |
| payvora_services | guest-orders |
| payvora_quotes | guest-orders |
| payvora_orders | guest-orders |
| payvora_payment_attempts | guest-orders |
| payvora_challenges | agent-payments |
| payvora_outbox | core |
| payvora_jobs | guest-orders |
| payvora_credit_package_prices | catalog |
| payvora_one_time_amounts | catalog |
| payvora_plan_topup_prices | auto-top-up |
| payvora_purchases | account-purchases |
| payvora_trials | trials |
| payvora_trial_signals | trials |
| payvora_catalogs | catalog-versions |
| payvora_catalog_entries | catalog-versions |
| payvora_voucher_batches | vouchers |
| payvora_vouchers | vouchers |
| payvora_voucher_redemptions | vouchers |
| payvora_credit_reservations | credit-reservations |
| payvora_credit_drips | credit-drips |
| payvora_addons | addons |
| payvora_account_addons | addons |

`payvora_accounts` is core. These columns stay on that table and belong to the named feature:

| Column | Owner | Note |
| --- | --- | --- |
| payvora_accounts.stripe_customer_id | core | Stripe customer. Stays on the account row. |
| payvora_accounts.stripe_subscription_id | subscriptions | Stays on the account row. |
| payvora_accounts.plan_id | subscriptions | Stays on the account row. The plan row itself is catalog. |
| payvora_accounts.status | subscriptions | Billing status stays on the account row. |
| payvora_accounts.billing_interval | subscriptions | Stays on the account row. |
| payvora_accounts.current_period_end | subscriptions | Stays on the account row. |
| payvora_accounts.cancel_at_period_end | subscriptions | Stays on the account row. |
| payvora_accounts.credits_balance | credits | Denormalized balance. Stays on the account row. |
| payvora_accounts.auto_purchase_extra_credits | auto-top-up | Stays on the account row. |
| payvora_accounts.pending_downgrade_plan_id | subscriptions | Stays on the account row. |
| payvora_accounts.pending_downgrade_interval | subscriptions | Stays on the account row. |
| payvora_accounts.stripe_schedule_id | subscriptions | Stays on the account row. |
| payvora_accounts.user_id | core | Host user link. Stays on the account row. |
| payvora_accounts.email | core | Stays on the account row. |
| payvora_accounts.name | core | Stays on the account row. |
| payvora_accounts.metadata_json | core | Stays on the account row. |
| payvora_accounts.canceled_reason_code | subscriptions | Stays on the account row. |
| payvora_accounts.canceled_custom_reason | subscriptions | Stays on the account row. |
| payvora_accounts.canceled_at | subscriptions | Stays on the account row. |
| payvora_accounts.paused_at | subscriptions | Stays on the account row. |
| payvora_accounts.pause_starts_at | subscriptions | Stays on the account row. |
| payvora_accounts.pause_ends_at | subscriptions | Stays on the account row. |
| payvora_accounts.last_pause_used_at | subscriptions | Stays on the account row. |
| payvora_accounts.last_save_offer_at | subscriptions | Stays on the account row. |
| payvora_accounts.spending_limit_credits | credits | Spending-limit columns stay on accounts and belong to credits. |
| payvora_accounts.spending_limit_period | credits | Spending-limit columns stay on accounts and belong to credits. |
| payvora_accounts.overage_enabled | metered-overage | Stays on the account row. |
| payvora_accounts.metered_overage_credits | metered-overage | Stays on the account row. |
| payvora_accounts.manual_plan_label | custom-contracts | Manual-plan columns stay on accounts. custom-contracts owns that behavior. |
| payvora_accounts.manual_plan_expires_at | custom-contracts | Manual-plan columns stay on accounts. custom-contracts owns that behavior. |
| payvora_accounts.blocked_at | core | Account blocks stay core. |
| payvora_accounts.catalog_id | catalog-versions | Bound catalog stays on the account row. |
| payvora_accounts.catalog_entry_id | catalog-versions | Bound catalog entry stays on the account row. |
| payvora_accounts.credit_debt | credit-debt | Debt has no table. The column stays on accounts. |
| payvora_accounts.seat_quantity | seats | Seats have no table. seat_quantity stays on accounts. |
| payvora_plans.visibility | catalog | Private visibility stays a catalog column. |
| payvora_catalog_entries.visibility | catalog-versions | Entry visibility stays on the catalog entry. |
| payvora_addons.visibility | addons | Add-on visibility stays on the add-on row. |
| payvora_addons.credits_per_period | addons | Zero is valid without credits. A positive value grants credits and is rejected when credits is off. |

## HTTP routes

| Route | Owner |
| --- | --- |
| GET /health | core |
| GET /v1/powered-by | core |
| GET /v1/plans | catalog |
| GET /v1/catalog/resolve | catalog-versions |
| GET /v1/credit-packages | catalog |
| GET /v1/one-time-prices | catalog |
| GET /v1/accounts/{accountId} | core |
| PATCH /v1/accounts/{accountId}/settings | subscriptions |
| PATCH /v1/accounts/{accountId}/customer | core |
| POST /v1/accounts/{accountId}/transfer-ownership | core |
| POST /v1/checkout/subscription | subscriptions |
| GET /v1/trials/current | trials |
| POST /v1/trials/setup-intent | trials |
| POST /v1/trials/start | trials |
| POST /v1/trials/replace-payment-method | trials |
| POST /v1/trials/switch-plan | trials |
| POST /v1/trials/convert | trials |
| POST /v1/trials/cancel | trials |
| POST /v1/checkout/credit-package | account-purchases |
| POST /v1/checkout/one-time | account-purchases |
| POST /v1/credits/debit | credits |
| POST /v1/credits/debit-with-top-up | auto-top-up |
| POST /v1/portal | subscriptions |
| POST /v1/discounts/validate | discounts |
| POST /v1/subscriptions/change | subscriptions |
| POST /v1/subscriptions/cancel | subscriptions |
| POST /v1/subscriptions/reactivate | subscriptions |
| POST /v1/subscriptions/pause | subscriptions |
| POST /v1/subscriptions/resume | subscriptions |
| POST /v1/subscriptions/preview-change | subscriptions |
| POST /v1/subscriptions/renew-early | subscriptions |
| POST /v1/subscriptions/save-offer | subscriptions |
| POST /v1/subscriptions/cancel-scheduled-downgrade | subscriptions |
| POST /v1/subscriptions/seats | seats |
| POST /v1/subscriptions/addons | addons |
| PATCH /v1/subscriptions/addons/{addonId} | addons |
| DELETE /v1/subscriptions/addons/{addonId} | addons |
| GET /v1/admin/discounts | discounts |
| POST /v1/admin/catalogs | catalog-versions |
| POST /v1/admin/catalogs/{catalogId}/entries | catalog-versions |
| POST /v1/admin/catalogs/{catalogId}/publish | catalog-versions |
| DELETE /v1/admin/catalogs/{catalogId} | catalog-versions |
| POST /v1/accounts/{accountId}/vouchers/redeem | vouchers |
| POST /v1/admin/vouchers/batches | vouchers |
| POST /v1/admin/vouchers/batches/{batchId}/disable | vouchers |
| POST /v1/admin/vouchers/batches/{batchId}/extend-expiry | vouchers |
| POST /v1/admin/vouchers/batches/{batchId}/top-up | vouchers |
| POST /v1/admin/vouchers/batches/{batchId}/revoke | vouchers |
| POST /v1/admin/vouchers/codes/{codeId}/disable | vouchers |
| POST /v1/admin/vouchers/codes/{codeId}/revoke | vouchers |
| POST /v1/admin/discounts | discounts |
| POST /v1/admin/discounts/{discountId}/sync | discounts |
| POST /v1/admin/discounts/{discountId}/deactivate | discounts |
| GET /v1/admin/discounts/{discountId}/redemptions | discounts |
| GET /v1/admin/accounts | core |
| GET /v1/admin/payments | core |
| GET /v1/admin/audit | core |
| GET /v1/admin/outbox/dead-letters | core |
| POST /v1/admin/outbox/{id}/replay | core |
| POST /v1/admin/credits/grant | credits |
| POST /v1/admin/accounts/{accountId}/custom-contract | custom-contracts |
| POST /v1/admin/accounts/{accountId}/manual-plan | custom-contracts |
| POST /v1/admin/accounts/{accountId}/change-plan | subscriptions |
| POST /v1/admin/accounts/{accountId}/credits/adjust | credits |
| POST /v1/admin/accounts/{accountId}/credits/forgive-debt | credit-debt |
| POST /v1/admin/accounts/{accountId}/clear-past-due | subscriptions |
| POST /v1/admin/accounts/{accountId}/block | core |
| POST /v1/admin/accounts/{accountId}/unblock | core |
| POST /internal/webhooks/stripe | core |
| GET /v1/services | guest-orders |
| GET /v1/services/{serviceId} | guest-orders |
| GET /v1/payment-capabilities | core |
| POST /v1/quotes | guest-orders |
| POST /v1/orders | guest-orders |
| GET /v1/orders/{orderId} | guest-orders |
| GET /v1/orders/{orderId}/result | guest-orders |
| POST /v1/orders/{orderId}/pay/checkout | guest-orders |
| POST /v1/orders/{orderId}/pay/spt | agent-payments |
| POST /v1/orders/{orderId}/pay/mpp | agent-payments |
| POST /v1/orders/{orderId}/refund-request | guest-orders |
| POST /v1/orders/{orderId}/cancel | guest-orders |
| GET /v1/orders/{orderId}/receipt | guest-orders |
| GET /v1/accounts/{accountId}/credits/balance | credits |
| POST /v1/accounts/{accountId}/credits/reservations | credit-reservations |
| POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/capture | credit-reservations |
| POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/release | credit-reservations |
| GET /v1/accounts/{accountId}/credits/ledger | credits |
| PUT /v1/accounts/{accountId}/spending-limit | credits |
| GET /v1/accounts/{accountId}/spending-limit | credits |
| POST /v1/accounts/{accountId}/purchases/credit-package/off-session | account-purchases |
| POST /v1/accounts/{accountId}/purchases/credit-package | account-purchases |
| GET /v1/admin/accounts/{accountId}/credits/ledger | credits |
| POST /v1/accounts/{accountId}/purchases/subscription | account-purchases |
| GET /v1/accounts/{accountId}/invoices | core |
| GET /v1/accounts/{accountId}/invoices/{invoiceId} | core |
| GET /v1/accounts/{accountId}/tax-ids | core |
| POST /v1/accounts/{accountId}/tax-ids | core |
| DELETE /v1/accounts/{accountId}/tax-ids/{taxId} | core |
| POST /v1/admin/refunds | core |
| POST /v1/admin/maintenance/prune | core |
| GET /v1/admin/addons | addons |
| POST /v1/admin/addons | addons |
| POST /v1/admin/catalog/plans | catalog |
| POST /v1/admin/catalog/plans/{planId}/overage-prices | metered-overage |
| POST /v1/admin/catalog/plans/{planId}/prices | catalog |
| POST /v1/admin/catalog/plans/{planId}/sync | catalog |
| POST /v1/admin/catalog/plans/{planId}/deactivate | catalog |
| POST /v1/admin/catalog/packages | catalog |
| POST /v1/admin/catalog/packages/{packageId}/prices | catalog |
| POST /v1/admin/catalog/packages/{packageId}/sync | catalog |
| POST /v1/admin/catalog/packages/{packageId}/deactivate | catalog |
| POST /v1/admin/catalog/one-time | catalog |
| POST /v1/admin/catalog/one-time/{offerId}/prices | catalog |
| POST /v1/admin/catalog/one-time/{offerId}/sync | catalog |
| POST /v1/admin/catalog/one-time/{offerId}/deactivate | catalog |
| POST /v1/admin/catalog/sync | catalog |
| POST /v1/admin/catalog/seed | catalog |
| GET /llms.txt | core |
| GET /openapi.json | core |

`PATCH /v1/accounts/{accountId}/settings` is owned by subscriptions because it edits the billing account. `autoPurchaseExtraCredits` belongs to auto-top-up and `overageEnabled` belongs to metered-overage. Skip the field whose feature is off.

`POST /v1/accounts/{accountId}/purchases/subscription` and the credit-package purchase routes are account-purchases. An SPT or MPP channel on those routes is agent-payments. `POST /v1/orders/{orderId}/pay/spt` and `pay/mpp` are agent-payments. Checkout payment of a guest order stays guest-orders.

## Stripe webhook events

The inbox row is core. `createWebhooks` in `packages/payvora/src/server/modules/webhooks.ts` is the only dispatcher.

| Event | Owner | Handler |
| --- | --- | --- |
| checkout.session.completed | core | createWebhooks.handleEvent calls onCheckoutCompleted |
| invoice.paid | subscriptions | createWebhooks.handleEvent calls onInvoicePaid |
| invoice.marked_uncollectible | subscriptions | createWebhooks.handleEvent records invoice.uncollectible and calls onSubscriptionDeleted |
| invoice.payment_failed | subscriptions | createWebhooks.handleEvent records invoice.payment_failed |
| subscription_schedule.completed | subscriptions | createWebhooks.handleEvent clears the pending downgrade |
| subscription_schedule.released | subscriptions | createWebhooks.handleEvent clears the pending downgrade |
| subscription_schedule.canceled | subscriptions | createWebhooks.handleEvent clears the pending downgrade |
| customer.subscription.trial_will_end | trials | createWebhooks.handleEvent calls trials.noteTrialEnding |
| setup_intent.setup_failed | trials | createWebhooks.handleEvent calls trials.noteSetupFailed |
| setup_intent.succeeded | subscriptions | createWebhooks.handleEvent pays the latest open invoice for past-due subscriptions |
| customer.subscription.updated | subscriptions | createWebhooks.handleEvent calls onSubscriptionUpdated |
| customer.subscription.deleted | subscriptions | createWebhooks.handleEvent calls onSubscriptionDeleted |
| payment_intent.* | core | createWebhooks.handleEvent calls onPaymentIntent |
| charge.dispute.* | core | createWebhooks.handleEvent calls onDispute |
| charge.refunded | core | createWebhooks.handleEvent calls onChargeRefunded |

`checkout.session.completed` stays core because `onCheckoutCompleted` in `packages/payvora/src/server/payvora-billing.ts` fans out on `metadata.kind`: subscription calls `activateSubscription`, custom_contract calls `activateCustomCheckout`, credit_package calls `grantPackage`, one_time calls `grantOneTime`, and order calls `markOrderPaid`. A `purchaseId` updates the purchase row.

`payment_intent.*` stays core. `onPaymentIntent` in `packages/payvora/src/server/payvora-orders.ts` settles a guest-order attempt or an account purchase.

## Reconcile, worker, and outbox tasks

| Task | Owner | Where |
| --- | --- | --- |
| reconcile.stale-attempts | guest-orders | runReconcile |
| reconcile.recover-attempts | guest-orders | runReconcile calls recoverAttempts |
| reconcile.recover-purchases | account-purchases | runReconcile calls recoverPurchases |
| reconcile.unpublished-outbox | core | runReconcile |
| reconcile.dead-letter-outbox | core | runReconcile |
| reconcile.due-downgrade | subscriptions | runReconcile then subscriptions.applyDueDowngrades |
| reconcile.expire-stale-attempts | guest-orders | runReconcile |
| reconcile.due-credit-lots | credits | runReconcile then credits.expireDueLots |
| reconcile.due-manual-plans | custom-contracts | runReconcile then accounts.expireDueManualPlans |
| reconcile.due-vouchers | vouchers | runReconcile then vouchers.expireDue |
| reconcile.due-reservations | credit-reservations | runReconcile then credits.expireDueReservations |
| reconcile.due-drips | credit-drips | runReconcile then credits.processDueDrips |
| reconcile.tax | core | runReconcile calls reconcileTax when stripe.tax.mode is stripe_tax |
| worker.fulfillment | guest-orders | workerCommand calls fulfillment.runOnce |
| worker.outbox | core | workerCommand calls outbox.processBatch |
| worker.vouchers | vouchers | workerCommand calls vouchers.expireDue |
| worker.reservations | credit-reservations | workerCommand calls credits.expireDueReservations |
| worker.drips | credit-drips | workerCommand calls credits.processDueDrips |
| worker.credit-lots | credits | workerCommand calls credits.expireDueLots |
| worker.manual-plans | custom-contracts | workerCommand calls accounts.expireDueManualPlans |
| worker.trials | trials | workerCommand calls trials.processDue |
| worker.prune | core | workerCommand calls maintenance.prune when retention.autoPruneInWorker is true |
| outbox.record | core | createDomainBus.record |
| outbox.process-batch | core | createDomainBus.processBatch |
| outbox.replay | core | createDomainBus.replay |
| maintenance.prune | core | createMaintenance.prune |

`workerCommand` in `packages/payvora/src/cli/commands.ts` runs fulfillment, the outbox batch, voucher expiry, reservation expiry, drip issue, lot expiry, manual-plan expiry, trial processing, and the optional prune. `runReconcile` reports those same due rows before it applies them, and it also recovers stale attempts and purchases.

## Domain events

| Event | Owner |
| --- | --- |
| subscription.created | subscriptions |
| subscription.renewed | subscriptions |
| subscription.upgraded | subscriptions |
| subscription.downgrade_scheduled | subscriptions |
| subscription.downgraded | subscriptions |
| subscription.canceled | subscriptions |
| subscription.cancel_scheduled | subscriptions |
| subscription.cancel_reverted | subscriptions |
| subscription.reactivated | subscriptions |
| subscription.paused | subscriptions |
| subscription.resumed | subscriptions |
| subscription.seats_updated | seats |
| subscription.addon_attached | addons |
| subscription.addon_detached | addons |
| subscription.past_due | subscriptions |
| subscription.recovered | subscriptions |
| invoice.paid | core |
| invoice.payment_failed | core |
| invoice.uncollectible | core |
| credit.granted | credits |
| credit.debited | credits |
| credit.refunded | credits |
| credit.expired | credits |
| credit.auto_top_up | auto-top-up |
| credit.threshold_crossed | credits |
| credit.reserved | credit-reservations |
| credit.captured | credit-reservations |
| credit.released | credit-reservations |
| credit.reservation_expired | credit-reservations |
| credit.debt_incurred | credit-debt |
| credit.debt_repaid | credit-debt |
| credit.debt_forgiven | credit-debt |
| credit.drip_issued | credit-drips |
| order.paid | guest-orders |
| order.fulfilled | guest-orders |
| order.failed | guest-orders |
| payment.refunded | core |
| dispute.created | core |
| dispute.updated | core |
| dispute.closed | core |
| contract.invoice_created | custom-contracts |
| trial.started | trials |
| trial.ending_soon | trials |
| trial.reminder_due | trials |
| trial.converted | trials |
| trial.canceled | trials |
| trial.charge_failed | trials |
| trial.setup_failed | trials |
| tax.charged_untaxed | core |
| tax.location_missing | core |
| voucher.created | vouchers |
| voucher.redeemed | vouchers |
| voucher.expired | vouchers |
| voucher.revoked | vouchers |
| voucher.batch_threshold_crossed | vouchers |

## Config keys

| Key | Owner | Note |
| --- | --- | --- |
| storage.databaseUrl | core |  |
| storage.sqlite | core |  |
| currency | core |  |
| quoteTtlSeconds | guest-orders |  |
| autoMigrate | core |  |
| liveAuthorized | core |  |
| publicUsageEndpoint | core |  |
| verifiedChannels | core |  |
| now | core |  |
| lock | core |  |
| blockDebitWhenPastDue | credits | Reads subscription status. Skip the check when subscriptions is off. |
| blockDebitWhenPaused | credits | Reads subscription pause. Skip the check when subscriptions is off. |
| creditThresholdPercents | credits |  |
| reportingCurrency | core |  |
| fxRateProvider | core |  |
| creditClawback | credits | Read by refunds and lost disputes. Skip the lot write when credits is off. |
| allowNegativeCreditBalance | credit-debt |  |
| blockDebitWhenInDebt | credit-debt |  |
| webhookVerifier | core |  |
| beforeStartTrial | trials |  |
| trialFailedCardCap | trials |  |
| retention.webhookInboxDays | core |  |
| retention.publishedOutboxDays | core |  |
| retention.expiredChallengesDays | agent-payments |  |
| retention.settledReservationsDays | credit-reservations |  |
| retention.batchSize | core |  |
| retention.autoPruneInWorker | core |  |
| stripe.secretKey | core |  |
| stripe.webhookSecret | core |  |
| stripe.businessProfileId | core | MPP reads it. Agent payments reject a live MPP charge when it is missing. |
| stripe.mode | core |  |
| stripe.channels | core | checkout, spt, and mpp. SPT and MPP belong to agent-payments. |
| stripe.tax.mode | core | Tax is stripe.tax, not a selectable feature. |
| stripe.tax.defaultTaxBehavior | core | Tax is stripe.tax, not a selectable feature. |
| stripe.tax.defaultTaxCode | core | Tax is stripe.tax, not a selectable feature. |
| stripe.tax.billingAddressCollection | core | Tax is stripe.tax, not a selectable feature. |
| stripe.tax.collectTaxIds | core | Customer tax IDs stay core. |
| stripe.tax.onCalculationError | core | Tax is stripe.tax, not a selectable feature. |
| stripe.fetchImpl | core |  |
| stripe.requestMetadataTag | core |  |
| stripe.apiVersion | core |  |
| stripe.automaticTax | rejected | rejectRetiredTaxKeys throws INVALID_CONFIG. Use stripe.tax. |
| stripe.automaticTaxFallback | rejected | rejectRetiredTaxKeys throws INVALID_CONFIG. Use stripe.tax.onCalculationError. |

## Environment variables

| Variable | Owner | Config key |
| --- | --- | --- |
| PAYVORA_DATABASE_URL | core | storage.databaseUrl |
| PAYVORA_STRIPE_SECRET_KEY | core | stripe.secretKey |
| PAYVORA_STRIPE_WEBHOOK_SECRET | core | stripe.webhookSecret |
| PAYVORA_STRIPE_MODE | core | stripe.mode |
| PAYVORA_STRIPE_API_VERSION | core | stripe.apiVersion |
| PAYVORA_STRIPE_BUSINESS_PROFILE_ID | core | stripe.businessProfileId |
| PAYVORA_CHANNELS | core | stripe.channels |
| PAYVORA_VERIFIED_CHANNELS | core | verifiedChannels |
| PAYVORA_CURRENCY | core | currency |
| PAYVORA_LIVE_AUTHORIZED | core | liveAuthorized |
| PAYVORA_PUBLIC_USAGE_ENDPOINT | core | publicUsageEndpoint.enabled |
| PAYVORA_PUBLIC_USAGE_VERSION | core | publicUsageEndpoint.version |
| PAYVORA_TAX_MODE | core | stripe.tax.mode |
| PAYVORA_TAX_BEHAVIOR | core | stripe.tax.defaultTaxBehavior |
| PAYVORA_TAX_CODE | core | stripe.tax.defaultTaxCode |
| PAYVORA_TAX_ON_ERROR | core | stripe.tax.onCalculationError |
| PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS | core | retention.webhookInboxDays |
| PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS | core | retention.publishedOutboxDays |
| PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS | agent-payments | retention.expiredChallengesDays |
| PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS | credit-reservations | retention.settledReservationsDays |
| PAYVORA_RETENTION_BATCH_SIZE | core | retention.batchSize |
| PAYVORA_RETENTION_AUTO_PRUNE | core | retention.autoPruneInWorker |
| PAYVORA_BUYER_BASE_URL | guest-orders | Buyer CLI only. Not read by configFromEnv. |
| PAYVORA_ORDER_ACCESS_TOKEN | guest-orders | Buyer CLI only. Not read by configFromEnv. |
| PAYVORA_SPT_TOKEN | agent-payments | Buyer CLI only. Not read by configFromEnv. |
| PAYVORA_PAYMENT_CREDENTIAL | agent-payments | Buyer CLI only. Not read by configFromEnv. |
| PAYVORA_MYSQL_URL | core | Test harness only. Not read by configFromEnv. |

## CLI commands

| Command | Owner | Source |
| --- | --- | --- |
| info --json | core | capabilities.cli |
| doctor --json | core | capabilities.cli |
| migrate | core | capabilities.cli |
| migrate status | core | capabilities.cli |
| inspect --json | core | capabilities.cli |
| init --json | core | capabilities.cli |
| init --apply | core | capabilities.cli |
| docs --topic <topic> | core | capabilities.cli |
| reconcile --json | core | capabilities.cli |
| reconcile --apply | core | capabilities.cli |
| reconcile --enable-tax-on-existing-subscriptions | core | capabilities.cli |
| manifest --json | core | capabilities.cli |
| migrate plan | core | capabilities.cli |
| config validate --json | core | capabilities.cli |
| discovery export --json | core | capabilities.cli |
| test --scenario <name> | core | capabilities.cli |
| buy <action> --base-url <url> | guest-orders | capabilities.cli |
| catalog seed --starter | catalog | capabilities.cli |
| catalog sync --all | catalog | capabilities.cli |
| catalog upsert-plan | catalog | capabilities.cli |
| catalog set-price | catalog | capabilities.cli |
| worker run --once --register <module> | core | capabilities.cli |
| init --recipe nest/next/node | core | capabilities.cli |
| mcp | guest-orders | capabilities.cli |
| prune | core | cli/main.ts |
| prune --dry-run | core | cli/main.ts |
| catalog upsert-pack | catalog | cli/commands.ts catalogCommand |
| catalog upsert-one-time | catalog | cli/commands.ts catalogCommand |
| help | core | cli/main.ts |

`buy` actions `spt` and `mpp` are agent-payments. `pack` and `plan` are account-purchases. The other buy actions are guest-orders. `mcp` serves guest-order Checkout and does not accept a machine-payment credential. `reconcile --enable-tax-on-existing-subscriptions` is core tax configuration. `prune`, `catalog upsert-pack`, `catalog upsert-one-time`, and `help` are real CLI commands. They are not entries in capabilities.cli.

## Cross-feature touches

Each touch names the file, the function, who reads or writes, and what a later step should do. skip leaves the call out when the other feature is off. reject refuses a call that asks for a feature that is off. No touch adds a new requirement.

### debit-sums-held-reservations

Features: credits, credit-reservations. credits reads. Later: skip.

File: `packages/payvora/src/server/modules/credits.ts`. Functions: `createCredits`, `applyCreditMutation`, `reserveCredits`, `captureReservation`, `balanceView`, `assertSpendingLimit`.

Debit, capture, and the balance view add sumHeldReservations to the available balance. When credit-reservations is off, treat the held sum as zero. Do not make credits require credit-reservations.

### spending-limit-sums-held-reservations

Features: credits, credit-reservations. credits reads. Later: skip.

File: `packages/payvora/src/server/modules/accounts.ts`. Functions: `spendingUsage`.

The spending-limit usage adds held reservations to used credits. When credit-reservations is off, omit that sum.

### debit-reads-block-and-debt

Features: core, credits, credit-debt. credits reads. Later: skip.

File: `packages/payvora/src/server/modules/credits.ts`. Functions: `createCredits`, `applyCreditMutation`, `reserveCredits`.

Debit, including the tryDebitWithAutoTopUp method, and reserve read blocked_at, which stays core and is always enforced. They also read credit_debt and blockDebitWhenInDebt. When credit-debt is off, skip the debt check. A credit grant in applyCreditMutation repays credit_debt before it writes a lot. Skip that repayment when credit-debt is off. Do not make credits require credit-debt.

### reconcile-sweeps-optional-features

Features: core, vouchers, credit-reservations, custom-contracts, credit-drips, subscriptions, credits. core reads. Later: skip.

File: `packages/payvora/src/server/modules/reconcile.ts`. Functions: `runReconcile`.

runReconcile reports and then expires vouchers, reservations, manual plans, drips, credit lots, and scheduled downgrades. The same sweeps run from workerCommand. Skip each sweep when its feature is off. Core does not require those features.

### webhook-calls-trials

Features: core, trials. core writes. Later: skip.

File: `packages/payvora/src/server/modules/webhooks.ts`. Functions: `createWebhooks`.

handleEvent calls trials.noteTrialEnding for customer.subscription.trial_will_end and trials.noteSetupFailed for setup_intent.setup_failed. Skip both when trials is off.

### billing-view-reads-open-trial

Features: core, trials. core reads. Later: skip.

File: `packages/payvora/src/server/payvora-orders.ts`. Functions: `billingView`.

`accounts.get` attaches `activeTrial` from `findOpenTrial` when trials is on. The summary includes `targetPlanName` and `hasPaymentMethod` and omits payment method ids, card fingerprints, and Stripe secrets. When trials is off, `activeTrial` is `null` and `payvora_trials` is not read. `trials.getForAccount` and `trials.listForAccount` are the same reads for the open trial and the full history.

### renewal-rolls-credit-lots

Features: subscriptions, credits, credit-drips, seats, addons, catalog-versions. subscriptions writes. Later: skip.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `activateSubscription`, `onInvoicePaid`.

Both call releaseSubscriptionCredits in credits.ts for a normal plan. A custom contract takes the other branch in onInvoicePaid and grants subscription.metadata.creditsPerPeriod instead. That grant is the custom-contract touch. The plan path reads catalog-versions through catalogs.perPeriodCredits, multiplies by seat_quantity when the plan scales with seats, adds addon credits, and inserts a credit drip for an annual monthly drip. Skip the grant when credits is off. Skip the seat multiplier when seats is off. Skip the addon amount when addons is off. Skip the drip insert when credit-drips is off. Skip the catalog-entry override when catalog-versions is off and use the plan credits. Subscriptions does not require credits.

### plan-change-rolls-credit-lots

Features: subscriptions, credits, catalog-versions. subscriptions writes. Later: skip.

File: `packages/payvora/src/server/modules/subscriptions.ts`. Functions: `createSubscriptions`.

The applyDueDowngrades method calls credits.rollPlanLots and catalogs.termsFor. applyCreditMutation also rolls lots when the reason is subscription_renewal or subscription_upgrade. Skip the lot roll when credits is off. Skip the versioned terms when catalog-versions is off.

### refund-clawback-credits-and-debt

Features: core, credits, credit-debt. core writes. Later: skip.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `refundOrder`, `refundPurchase`, `refundPaymentLog`.

Those refunds call applyClawback in credits.ts. applyChargeRefund and applyDispute in money.ts do the same for charge.refunded and a lost dispute. applyClawback zeroes matching credit lots and, when allowNegativeCreditBalance leaves a shortfall, calls recordCreditDebt. Skip the lot write when credits is off. Skip the debt write when credit-debt is off. These functions do not update voucher batches, vouchers, or voucher redemptions.

### voucher-revoke-writes-lots-and-debt

Features: vouchers, credits, credit-debt. vouchers writes. Later: skip.

File: `packages/payvora/src/server/modules/vouchers.ts`. Functions: `removeUnspent`.

Expiry and revoke zero the redemption lot and a revoke can call recordCreditDebt. vouchers already requires credits, so that edge stays. Skip the debt write when credit-debt is off. Do not make vouchers require credit-debt.

### catalog-resolution-reads-versions

Features: catalog, catalog-versions. catalog reads. Later: skip.

File: `packages/payvora/src/server/modules/catalogs.ts`. Functions: `resolveForAccount`, `termsFor`, `perPeriodCredits`.

Checkout, purchases, downgrades, and credit release read the bound or overlay catalog. When catalog-versions is off, resolve the live plan price and the plan creditsPerPeriod. Do not make catalog require catalog-versions.

### card-trial-grants-trial-lots

Features: trials, credits. trials writes. Later: reject.

File: `packages/payvora/src/server/modules/trials.ts`. Functions: `startTrial`.

startTrial calls credits.grant with the trial bucket. trials does not require credits. Reject trialCredits greater than zero when credits is off. A zero grant can be skipped. applyConversion calls releaseSubscriptionCredits, which follows the renewal touch.

### metered-overage-when-lots-are-empty

Features: credits, metered-overage. credits writes. Later: skip.

File: `packages/payvora/src/server/modules/credits.ts`. Functions: `applyCreditMutation`, `captureReservation`.

A debit or capture that cannot be covered by lots bills the meter when the plan overage mode is metered and the account has overage enabled. Skip that path when metered-overage is off and return the insufficient-credits result. Do not make credits require metered-overage. Checkout createSubscription and payvora-purchases checkoutPurchase call overageLine in checkout.ts and should skip the extra subscription item the same way.

### machine-payment-creates-subscription

Features: account-purchases, agent-payments, subscriptions. account-purchases writes. Later: reject.

File: `packages/payvora/src/server/payvora-purchases.ts`. Functions: `payPurchase`, `settleAccountPurchase`.

An SPT or MPP purchase whose kind is subscription calls taxedSubscriptionFromCharge and then activateSubscription. Reject that kind when subscriptions is off. A credit-package machine purchase does not create a subscription. Do not make account-purchases require subscriptions. Guest-order SPT and MPP charges stay on the order and do not create a subscription.

### auto-top-up-uses-plan-prices

Features: credits, auto-top-up. credits reads. Later: reject.

File: `packages/payvora/src/server/modules/credits.ts`. Functions: `createCredits`.

The tryDebitWithAutoTopUp method reads plan top-up prices and invoices one. Reject that call when auto-top-up is off. Ordinary debit does not read those prices. Do not make credits require auto-top-up. The updateSettings method on createAccounts writes auto_purchase_extra_credits; skip that field when auto-top-up is off.

### addon-credits-need-credits

Features: addons, credits. addons writes. Later: reject.

File: `packages/payvora/src/server/modules/catalog.ts`. Functions: `upsertAddon`.

upsertAddon accepts creditsPerPeriod of zero. syncSubscriptionItems in subscriptions.ts adds addon.creditsPerPeriod into the credit grant. Reject a positive creditsPerPeriod when credits is off. Skip the addon credit amount when credits is off. Do not make addons require credits.

### save-offer-grants-credits

Features: subscriptions, credits. subscriptions writes. Later: reject.

File: `packages/payvora/src/server/modules/subscriptions.ts`. Functions: `createSubscriptions`.

The grantSaveOffer method calls credits.grant. Reject it when credits is off. Subscriptions does not require credits.

### checkout-reads-discounts-addons-and-seats

Features: subscriptions, discounts, addons, seats, metered-overage, catalog-versions. subscriptions reads. Later: reject.

File: `packages/payvora/src/server/modules/checkout.ts`. Functions: `createSubscription`.

createSubscription validates a discount code, attaches add-ons, sends a seat quantity, and calls overageLine and catalogs.termsFor. Reject a request that sends add-ons, a quantity above one, or a promotion code when that feature is off. Skip the versioned terms and the overage item when those features are off. trialPeriodDays on this Checkout session is a Stripe subscription trial argument. It does not write payvora_trials, so it stays on subscriptions and is not gated by the trials feature.

### prune-deletes-challenges-and-reservations

Features: core, agent-payments, credit-reservations. core writes. Later: skip.

File: `packages/payvora/src/server/modules/maintenance.ts`. Functions: `createMaintenance`.

prune deletes expired challenges and settled reservations along with the webhook inbox and published outbox. Skip the challenge delete when agent-payments is off and the reservation delete when credit-reservations is off.

### manual-plan-expiry-closes-credits

Features: custom-contracts, credits. custom-contracts writes. Later: skip.

File: `packages/payvora/src/server/modules/accounts.ts`. Functions: `createAccounts`.

The expireDueManualPlans method calls closePlanCredits. Skip the lot close when credits is off and still clear the manual-plan columns. custom-contracts does not require credits.

### credit-package-grants-credits

Features: account-purchases, credits. account-purchases writes. Later: reject.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `grantPackage`.

grantPackage calls credits.grant. The off-session path is buyCreditPackageOffSession on createPurchases, and settleAccountPurchase calls grantPackage after an SPT or MPP pack charge. Reject a credit-package purchase when credits is off. Do not make account-purchases require credits, because a subscription purchase does not grant a pack.

### credit-package-checks-active-subscription

Features: account-purchases, subscriptions. account-purchases reads. Later: skip.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `requirePackEligible`, `grantPackage`.

requirePackEligible and grantPackage refuse a pack unless the account is active, has a Stripe subscription, and is not set to cancel at period end. Do not make account-purchases require subscriptions. When subscriptions is off, drop that gate and still reject a blocked account.

### one-time-price-grants-credits

Features: catalog, credits, guest-orders. catalog writes. Later: reject.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `grantOneTime`.

grantOneTime grants creditsGranted from the one-time price. fulfillCatalogOrder in payvora-purchases.ts does the same for a paid catalog order. creditsGranted of zero is valid and writes no lot. Reject a price or order with creditsGranted greater than zero when credits is off. Do not make catalog or guest-orders require credits.

### custom-contract-grants-credits

Features: custom-contracts, credits. custom-contracts writes. Later: reject.

File: `packages/payvora/src/server/modules/contracts.ts`. Functions: `createCustomContract`.

createCustomContract throws when creditsPerPeriod is not a positive integer. activateCustomCheckout and activateSendInvoiceContract in payvora-billing.ts grant that amount, and the contract branch of onInvoicePaid grants it again on renewal. Do not make custom-contracts require credits. A later step should accept creditsPerPeriod 0, the way a plan already does, skip the grant when credits is off, and reject only a positive amount while credits is off.

### manual-plan-grants-credits

Features: custom-contracts, credits. custom-contracts writes. Later: reject.

File: `packages/payvora/src/server/modules/admin.ts`. Functions: `createAdmin`.

The assignManualPlan method throws unless credits is a positive integer, then calls credits.grant. Do not make custom-contracts require credits. A later step should allow a zero credit amount when credits is off and reject a positive amount.

### seat-increase-grants-credits

Features: seats, credits, catalog-versions, credit-drips. seats writes. Later: skip.

File: `packages/payvora/src/server/modules/subscriptions.ts`. Functions: `createSubscriptions`.

The updateSeats method grants the seat delta when the plan scales credits with seats, reads the catalog entry for the annual release mode, and resizes the active drip. Skip the grant when credits is off. Skip the catalog-entry read when catalog-versions is off. Skip the drip resize when credit-drips is off. The seat quantity itself still updates. Do not make seats require credits.

### invoice-paid-completes-trial

Features: subscriptions, trials. subscriptions writes. Later: skip.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `onInvoicePaid`.

A subscription_create invoice whose subscription metadata has payvora_trial_id calls trials.completeFromSubscription. Skip that call when trials is off. trials already requires subscriptions, so this is not a new edge back to subscriptions.

### settlement-records-discount-redemption

Features: discounts, account-purchases, subscriptions, guest-orders. discounts writes. Later: skip.

File: `packages/payvora/src/server/payvora-billing.ts`. Functions: `recordRedemption`.

grantPackage, grantOneTime, and subscription activation call recordRedemption when the session has a discount code. priceAccountPurchase in payvora-purchases.ts also validates a code before an account purchase. Skip the redemption write, and reject a request that sends a promotion code, when discounts is off. Do not make those features require discounts.

## Pairs

| Features | Touches |
| --- | --- |
| credit-reservations+credits | debit-sums-held-reservations, spending-limit-sums-held-reservations |
| credit-debt+credits | debit-reads-block-and-debt, refund-clawback-credits-and-debt |
| credit-drips+credit-reservations+credits+custom-contracts+subscriptions+vouchers | reconcile-sweeps-optional-features |
| trials | webhook-calls-trials |
| addons+catalog-versions+credit-drips+credits+seats+subscriptions | renewal-rolls-credit-lots |
| catalog-versions+credits+subscriptions | plan-change-rolls-credit-lots |
| credit-debt+credits+vouchers | voucher-revoke-writes-lots-and-debt |
| catalog+catalog-versions | catalog-resolution-reads-versions |
| credits+trials | card-trial-grants-trial-lots |
| credits+metered-overage | metered-overage-when-lots-are-empty |
| account-purchases+agent-payments+subscriptions | machine-payment-creates-subscription |
| auto-top-up+credits | auto-top-up-uses-plan-prices |
| addons+credits | addon-credits-need-credits |
| credits+subscriptions | save-offer-grants-credits |
| addons+catalog-versions+discounts+metered-overage+seats+subscriptions | checkout-reads-discounts-addons-and-seats |
| agent-payments+credit-reservations | prune-deletes-challenges-and-reservations |
| credits+custom-contracts | manual-plan-expiry-closes-credits, custom-contract-grants-credits, manual-plan-grants-credits |
| account-purchases+credits | credit-package-grants-credits |
| account-purchases+subscriptions | credit-package-checks-active-subscription |
| catalog+credits+guest-orders | one-time-price-grants-credits |
| catalog-versions+credit-drips+credits+seats | seat-increase-grants-credits |
| subscriptions+trials | invoice-paid-completes-trial |
| account-purchases+discounts+guest-orders+subscriptions | settlement-records-discount-redemption |
