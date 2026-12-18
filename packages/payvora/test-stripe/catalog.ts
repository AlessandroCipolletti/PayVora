import { accountBlocks } from './scenarios/account-blocks.js'
import { accountSubscriptionSpt } from './scenarios/account-subscription-spt.js'
import { apiVersion } from './scenarios/api-version.js'
import { cancelReactivate } from './scenarios/cancel-reactivate.js'
import { catalogPriceSync } from './scenarios/catalog-price-sync.js'
import { customerSync } from './scenarios/customer-sync.js'
import { disputeCorrelationAndRefunds } from './scenarios/dispute-correlation-and-refunds.js'
import { dunning } from './scenarios/dunning.js'
import { disputes } from './scenarios/disputes.js'
import { doctor } from './scenarios/doctor.js'
import { idempotency } from './scenarios/idempotency.js'
import { intervalSwitchEarlyRenewal } from './scenarios/interval-switch-early-renewal.js'
import { invoicesTaxIds } from './scenarios/invoices-tax-ids.js'
import { multiCurrency } from './scenarios/multi-currency.js'
import { oneActiveSubscription } from './scenarios/one-active-subscription.js'
import { pauseResume } from './scenarios/pause-resume.js'
import { portal } from './scenarios/portal.js'
import { priceReuseAndDeactivation } from './scenarios/price-reuse-and-deactivation.js'
import { privatePlans } from './scenarios/private-plans.js'
import { publishReusesPrices } from './scenarios/publish-reuses-prices.js'
import { reconcile } from './scenarios/reconcile.js'
import { refunds } from './scenarios/refunds.js'
import { addons } from './scenarios/addons.js'
import { autoTopUpActivation } from './scenarios/auto-top-up-activation.js'
import { autoTopUpFailure } from './scenarios/auto-top-up-failure.js'
import { autoTopUpPaid } from './scenarios/auto-top-up-paid.js'
import { creditDebt } from './scenarios/credit-debt.js'
import { creditDrips } from './scenarios/credit-drips.js'
import { dripPastDue } from './scenarios/drip-past-due.js'
import { creditGrants } from './scenarios/credit-grants.js'
import { creditReservations } from './scenarios/credit-reservations.js'
import { discountDurations } from './scenarios/discount-durations.js'
import { discountRestrictions } from './scenarios/discount-restrictions.js'
import { discountSync } from './scenarios/discount-sync.js'
import { meterNegativeAdjustment } from './scenarios/meter-negative-adjustment.js'
import { meterPriceCreate } from './scenarios/meter-price-create.js'
import { meterUsageInvoice } from './scenarios/meter-usage-invoice.js'
import { meteredOverageActivation } from './scenarios/metered-overage-activation.js'
import { offSessionCheckoutFallback } from './scenarios/off-session-checkout-fallback.js'
import { offSessionOneTime } from './scenarios/off-session-one-time.js'
import { offSessionPack } from './scenarios/off-session-pack.js'
import { refundClawback } from './scenarios/refund-clawback.js'
import { saveOffer } from './scenarios/save-offer.js'
import { cardTrial } from './scenarios/card-trial.js'
import { contractBankTransfer } from './scenarios/contract-bank-transfer.js'
import { contractCardSwitchesCollection } from './scenarios/contract-card-switches-collection.js'
import { contractInvoiceFields } from './scenarios/contract-invoice-fields.js'
import { contractIntervalAndEnd } from './scenarios/contract-interval-and-end.js'
import { contractReplacesSubscription } from './scenarios/contract-replaces-subscription.js'
import { guestBuyerHttp } from './scenarios/guest-buyer-http.js'
import { guestCatalogCancelReceipt } from './scenarios/guest-catalog-cancel-receipt.js'
import { guestFulfillment } from './scenarios/guest-fulfillment.js'
import { guestQuoteOrder } from './scenarios/guest-quote-order.js'
import { guestStaleCheckout } from './scenarios/guest-stale-checkout.js'
import { invoiceChargeId } from './scenarios/invoice-charge-id.js'
import { manualPlanExpiry } from './scenarios/manual-plan-expiry.js'
import { mcpCheckoutUrl } from './scenarios/mcp-checkout-url.js'
import { mpp } from './scenarios/mpp.js'
import { nativeTrial } from './scenarios/native-trial.js'
import { processingRecovery } from './scenarios/processing-recovery.js'
import { seatAddonInterval } from './scenarios/seat-addon-interval.js'
import { seats } from './scenarios/seats.js'
import { spendingLimits } from './scenarios/spending-limits.js'
import { sptCharges } from './scenarios/spt-charges.js'
import { sptSafety } from './scenarios/spt-safety.js'
import { trialFailures } from './scenarios/trial-failures.js'
import { trialRefusals } from './scenarios/trial-refusals.js'
import { vouchersWithPurchase } from './scenarios/vouchers-with-purchase.js'
import { featureDisableBlocked } from './scenarios/feature-disable-blocked.js'
import { ui3ds } from './scenarios/ui-3ds.js'
import { uiCreditPack } from './scenarios/ui-credit-pack.js'
import { uiGuestOrder } from './scenarios/ui-guest-order.js'
import { uiOneTime } from './scenarios/ui-one-time.js'
import { uiSubscriptionPromo } from './scenarios/ui-subscription-promo.js'
import { uiSubscriptionTax } from './scenarios/ui-subscription-tax.js'
import { uiSubscriptionTrial } from './scenarios/ui-subscription-trial.js'
import { featureEnableApply } from './scenarios/feature-enable-apply.js'
import { taxEnableExisting } from './scenarios/tax-enable-existing.js'
import { taxGuestQuote } from './scenarios/tax-guest-quote.js'
import { taxInclusiveExclusive } from './scenarios/tax-inclusive-exclusive.js'
import { taxLocationMissing } from './scenarios/tax-location-missing.js'
import { taxOffSession } from './scenarios/tax-off-session.js'
import { taxRefund } from './scenarios/tax-refund.js'
import { taxSubscriptionRenewal } from './scenarios/tax-subscription-renewal.js'
import { taxUntaxedFallback } from './scenarios/tax-untaxed-fallback.js'
import { taxUpgradePreview } from './scenarios/tax-upgrade-preview.js'
import { subscribersStayOnEntry } from './scenarios/subscribers-stay-on-entry.js'
import { subscriptionCreate } from './scenarios/subscription-create.js'
import { subscriptionDowngrade } from './scenarios/subscription-downgrade.js'
import { subscriptionRenewal } from './scenarios/subscription-renewal.js'
import { subscriptionUpgrade } from './scenarios/subscription-upgrade.js'
import { taxFieldsOnPrices } from './scenarios/tax-fields-on-prices.js'
import { webhookIngestion } from './scenarios/webhook-ingestion.js'
import { webhooksAndOutbox } from './scenarios/webhooks-and-outbox.js'

export const scenarios = [
  customerSync,
  webhookIngestion,
  webhooksAndOutbox,
  idempotency,
  refunds,
  disputes,
  disputeCorrelationAndRefunds,
  invoicesTaxIds,
  reconcile,
  processingRecovery,
  doctor,
  apiVersion,
  accountBlocks,
  oneActiveSubscription,
  catalogPriceSync,
  priceReuseAndDeactivation,
  multiCurrency,
  taxFieldsOnPrices,
  privatePlans,
  publishReusesPrices,
  subscribersStayOnEntry,
  subscriptionCreate,
  subscriptionRenewal,
  subscriptionUpgrade,
  subscriptionDowngrade,
  intervalSwitchEarlyRenewal,
  pauseResume,
  cancelReactivate,
  dunning,
  portal,
  saveOffer,
  creditGrants,
  refundClawback,
  creditReservations,
  creditDebt,
  creditDrips,
  dripPastDue,
  spendingLimits,
  autoTopUpPaid,
  autoTopUpFailure,
  autoTopUpActivation,
  meterPriceCreate,
  meterUsageInvoice,
  meterNegativeAdjustment,
  meteredOverageActivation,
  offSessionPack,
  offSessionOneTime,
  offSessionCheckoutFallback,
  discountSync,
  discountDurations,
  discountRestrictions,
  addons,
  seatAddonInterval,
  seats,
  contractBankTransfer,
  invoiceChargeId,
  contractCardSwitchesCollection,
  contractInvoiceFields,
  contractIntervalAndEnd,
  contractReplacesSubscription,
  manualPlanExpiry,
  nativeTrial,
  cardTrial,
  trialRefusals,
  trialFailures,
  guestQuoteOrder,
  guestCatalogCancelReceipt,
  guestStaleCheckout,
  guestFulfillment,
  guestBuyerHttp,
  sptCharges,
  accountSubscriptionSpt,
  sptSafety,
  mpp,
  mcpCheckoutUrl,
  vouchersWithPurchase,
  taxOffSession,
  taxInclusiveExclusive,
  taxSubscriptionRenewal,
  taxEnableExisting,
  taxLocationMissing,
  taxUntaxedFallback,
  taxUpgradePreview,
  taxRefund,
  taxGuestQuote,
  featureEnableApply,
  featureDisableBlocked,
  uiSubscriptionTax,
  uiSubscriptionPromo,
  uiSubscriptionTrial,
  uiCreditPack,
  uiOneTime,
  uiGuestOrder,
  ui3ds,
]
