// Copy this file into the host. examples/owner-billing/run.ts is only the in-repo runner.
// Feature set: saas-credits
import assert from 'node:assert/strict'
import { createTestPayvora } from 'payvora/testing'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }
const { payvora, stripe } = await createTestPayvora({ features: 'saas-credits', channels: ['checkout'] })
const plan = await payvora.catalog.upsertPlan({
  slug: 'starter',
  name: 'Starter',
  creditsPerPeriod: 1000,
  displayOrder: 1,
  fullMonthlyListAmountCents: 3900,
  discountedMonthlyAmountCents: 2900,
  annualDisplayMonthlyAmountCents: 1900,
})
await payvora.catalog.syncPlan(plan.id)
const session = await payvora.checkout.createSubscription({ accountId: 'acct_owner', planId: plan.id, billingInterval: 'month', userId: 'user_owner', ...urls })
await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
const debited = await payvora.credits.tryDebit({ accountId: 'acct_owner', amount: 10, reason: 'generation', idempotencyKey: 'owner-debit' })
assert.equal(debited.balanceAfter, 990)
await payvora.close()
console.log(JSON.stringify({ ok: true, recipe: 'owner-billing', balanceAfter: debited.balanceAfter }))
