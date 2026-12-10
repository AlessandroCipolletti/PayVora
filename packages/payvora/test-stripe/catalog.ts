import { accountBlocks } from './scenarios/account-blocks.js'
import { apiVersion } from './scenarios/api-version.js'
import { cancelReactivate } from './scenarios/cancel-reactivate.js'
import { catalogPriceSync } from './scenarios/catalog-price-sync.js'
import { customerSync } from './scenarios/customer-sync.js'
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
import { seats } from './scenarios/seats.js'
import { subscribersStayOnEntry } from './scenarios/subscribers-stay-on-entry.js'
import { subscriptionCreate } from './scenarios/subscription-create.js'
import { subscriptionDowngrade } from './scenarios/subscription-downgrade.js'
import { subscriptionRenewal } from './scenarios/subscription-renewal.js'
import { subscriptionUpgrade } from './scenarios/subscription-upgrade.js'
import { taxFieldsOnPrices } from './scenarios/tax-fields-on-prices.js'
import { webhookIngestion } from './scenarios/webhook-ingestion.js'

export const scenarios = [
  customerSync,
  webhookIngestion,
  idempotency,
  refunds,
  disputes,
  invoicesTaxIds,
  reconcile,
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
  seats,
]
