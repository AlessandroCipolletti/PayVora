import { accountBlocks } from './scenarios/account-blocks.js'
import { apiVersion } from './scenarios/api-version.js'
import { catalogPriceSync } from './scenarios/catalog-price-sync.js'
import { customerSync } from './scenarios/customer-sync.js'
import { disputes } from './scenarios/disputes.js'
import { doctor } from './scenarios/doctor.js'
import { idempotency } from './scenarios/idempotency.js'
import { invoicesTaxIds } from './scenarios/invoices-tax-ids.js'
import { multiCurrency } from './scenarios/multi-currency.js'
import { oneActiveSubscription } from './scenarios/one-active-subscription.js'
import { priceReuseAndDeactivation } from './scenarios/price-reuse-and-deactivation.js'
import { privatePlans } from './scenarios/private-plans.js'
import { publishReusesPrices } from './scenarios/publish-reuses-prices.js'
import { reconcile } from './scenarios/reconcile.js'
import { refunds } from './scenarios/refunds.js'
import { subscribersStayOnEntry } from './scenarios/subscribers-stay-on-entry.js'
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
]
