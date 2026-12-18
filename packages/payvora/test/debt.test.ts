// Feature coverage: creditDebtTracking
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import type { Payvora } from '../dist/server/index.js'
import type { FakeStripe } from '../dist/stripe/fake.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribed(options: Parameters<typeof createTestPayvora>[0], accountId: string) {
  const ctx = await createTestPayvora(options)
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: `debt-${accountId}`,
    name: 'Debt',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, accountId }
}

async function spendRenewal(payvora: Payvora, stripe: FakeStripe, accountId: string) {
  const subId = (await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''
  await payvora.webhooks.handleEvent(stripe.emitRenewal(subId))
  await payvora.credits.tryDebit({ accountId, amount: 140, reason: 'use', idempotencyKey: `spend-${accountId}` })
  const renewal = (await payvora.admin.listPayments(accountId)).items.find((item: { type: string }) => item.type === 'renewal')
  if (!renewal) throw new Error('missing renewal')
  return renewal as { id: string; providerObjectId: string; amountCents: number }
}

test('the default clawback keeps a zero floor', async () => {
  const { payvora, stripe, accountId } = await subscribed({ creditClawback: 'unspent_full' }, 'ws_floor')
  const renewal = await spendRenewal(payvora, stripe, accountId)
  await payvora.admin.refund({ paymentLogId: renewal.id, creditClawback: 'unspent_full' })
  const balance = await payvora.credits.getBalance(accountId)
  assert.equal(balance.available, 0)
  assert.equal(balance.debt, 0)
  assert.equal(balance.netAvailable, 0)
  await payvora.close()
})

test('refunds, lost disputes, and voucher revokes record debt and grants repay it', async () => {
  const { payvora, stripe } = await subscribed({ creditClawback: 'unspent_full', allowNegativeCreditBalance: true }, 'ws_debt')
  const seen: PayvoraDomainEvent[] = []
  payvora.events.on('*', (event) => {
    seen.push(event)
  })
  const renewal = await spendRenewal(payvora, stripe, 'ws_debt')
  await payvora.admin.refund({ paymentLogId: renewal.id, creditClawback: 'unspent_full' })
  const owed = await payvora.credits.getBalance('ws_debt')
  assert.equal(owed.available, 0)
  assert.equal(owed.debt, 40)
  assert.equal(owed.netAvailable, -40)
  await assert.rejects(() => payvora.credits.tryDebit({ accountId: 'ws_debt', amount: 1, reason: 'blocked', idempotencyKey: 'debt-debit' }), (error: unknown) => error instanceof PayvoraError && error.code === 'CREDIT_DEBT_OUTSTANDING')
  await assert.rejects(() => payvora.credits.tryDebitWithAutoTopUp({ accountId: 'ws_debt', amount: 1, reason: 'blocked', idempotencyKey: 'debt-autotopup' }), (error: unknown) => error instanceof PayvoraError && error.code === 'CREDIT_DEBT_OUTSTANDING')
  await assert.rejects(() => payvora.credits.reserve({ accountId: 'ws_debt', amount: 1, reason: 'blocked', idempotencyKey: 'debt-hold' }), (error: unknown) => error instanceof PayvoraError && error.code === 'CREDIT_DEBT_OUTSTANDING')

  const partial = await payvora.credits.grant({ accountId: 'ws_debt', amount: 10, reason: 'repay', idempotencyKey: 'repay-10' })
  assert.equal(partial.amount, 0)
  assert.equal((await payvora.credits.getBalance('ws_debt')).debt, 30)
  const cleared = await payvora.credits.grant({ accountId: 'ws_debt', amount: 50, reason: 'repay', idempotencyKey: 'repay-50' })
  assert.equal(cleared.amount, 20)
  const repaid = await payvora.credits.getBalance('ws_debt')
  assert.equal(repaid.debt, 0)
  assert.equal(repaid.available, 20)
  assert.equal(repaid.netAvailable, 20)

  const dispute = await subscribed({ creditClawback: 'unspent_full', allowNegativeCreditBalance: true }, 'ws_lost')
  const lostRenewal = await spendRenewal(dispute.payvora, dispute.stripe, 'ws_lost')
  const invoice = await dispute.stripe.retrieveInvoice(lostRenewal.providerObjectId)
  await dispute.payvora.webhooks.handleEvent({
    id: 'evt_debt_lost',
    type: 'charge.dispute.closed',
    data: { object: { payment_intent: invoice.paymentIntentId, invoice: invoice.id, status: 'lost', amount: lostRenewal.amountCents } },
  })
  assert.equal((await dispute.payvora.credits.getBalance('ws_lost')).debt, 40)
  await dispute.payvora.close()

  const created = await payvora.admin.vouchers.createBatch({ name: 'Debt voucher', kind: 'shared', code: 'debt-code', creditsAmount: 40, maxRedemptions: 1 })
  await payvora.vouchers.redeem({ accountId: 'ws_voucher', code: created.codes[0]!.code, idempotencyKey: 'redeem-debt' })
  await payvora.credits.tryDebit({ accountId: 'ws_voucher', amount: 15, reason: 'use', idempotencyKey: 'voucher-spend' })
  const revoked = await payvora.admin.vouchers.revokeCode(created.codes[0]!.id)
  assert.equal(revoked.clawedBack, 25)
  assert.equal((await payvora.credits.getBalance('ws_voucher')).debt, 15)
  assert.equal((await payvora.credits.getBalance('ws_voucher')).available, 0)

  const forgiven = await payvora.admin.forgiveCreditDebt({ accountId: 'ws_voucher', amount: 6, reason: 'goodwill', idempotencyKey: 'forgive-6' })
  assert.equal(forgiven.forgiven, 6)
  assert.equal(forgiven.debt, 9)
  const replay = await payvora.admin.forgiveCreditDebt({ accountId: 'ws_voucher', amount: 6, reason: 'goodwill', idempotencyKey: 'forgive-6' })
  assert.equal(replay.replayed, true)
  assert.equal(replay.debt, 9)
  await assert.rejects(() => payvora.admin.forgiveCreditDebt({ accountId: 'ws_debt', amount: 1, reason: 'wrong-key', idempotencyKey: 'forgive-6' }), (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT')

  const repayBatch = await payvora.admin.vouchers.createBatch({ name: 'Repay voucher', kind: 'shared', code: 'repay-code', creditsAmount: 4, maxRedemptions: 1 })
  await payvora.vouchers.redeem({ accountId: 'ws_voucher', code: repayBatch.codes[0]!.code, idempotencyKey: 'redeem-repay' })
  assert.equal((await payvora.credits.getBalance('ws_voucher')).debt, 5)
  assert.equal((await payvora.credits.getBalance('ws_voucher')).available, 0)
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ isAdmin: true, accountId: 'admin' }) })
  const response = await handler(new Request('http://payvora.test/v1/admin/accounts/ws_voucher/credits/forgive-debt', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'forgive-rest' },
    body: JSON.stringify({ reason: 'close' }),
  }))
  assert.equal(response.status, 200)
  const after = await payvora.credits.getBalance('ws_voucher')
  assert.equal(after.debt, 0)
  assert.equal(after.netAvailable, 0)
  assert.ok(seen.some((event) => event.type === 'credit.debt_incurred'))
  assert.ok(seen.some((event) => event.type === 'credit.debt_repaid'))
  assert.ok(seen.some((event) => event.type === 'credit.debt_forgiven'))
  await payvora.close()
})

test('debits stay open when the debt block is turned off', async () => {
  const { payvora, stripe, accountId } = await subscribed({ creditClawback: 'unspent_full', allowNegativeCreditBalance: true, blockDebitWhenInDebt: false }, 'ws_open')
  const subId = (await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''
  await payvora.webhooks.handleEvent(stripe.emitRenewal(subId))
  await payvora.credits.grant({ accountId, amount: 20, reason: 'extra', idempotencyKey: 'open-extra', metadata: { bucket: 'topup' } })
  await payvora.credits.tryDebit({ accountId, amount: 140, reason: 'use', idempotencyKey: 'open-spend' })
  const renewal = (await payvora.admin.listPayments(accountId)).items.find((item: { type: string }) => item.type === 'renewal')
  if (!renewal) throw new Error('missing renewal')
  await payvora.admin.refund({ paymentLogId: renewal.id, creditClawback: 'unspent_full' })
  const owed = await payvora.credits.getBalance(accountId)
  assert.equal(owed.available, 20)
  assert.equal(owed.debt, 40)
  const debited = await payvora.credits.tryDebit({ accountId, amount: 5, reason: 'still', idempotencyKey: 'open-debit' })
  assert.equal(debited.balanceAfter, 15)
  assert.equal((await payvora.credits.getBalance(accountId)).debt, 40)
  await payvora.close()
})
