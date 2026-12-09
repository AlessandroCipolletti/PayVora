import { PayvoraError } from '../../errors.js'
import { ledgerResult } from './helpers.js'
import type { ModuleHost } from './host.js'

export function createCredits(host: ModuleHost) {
  return {
    grant: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string; kind?: string; metadata?: Record<string, unknown> }) => host.mutateCredits({ ...input, direction: 'credit', kind: input.kind ?? 'grant' }),
    tryDebit: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' }),
    refund: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => host.mutateCredits({ ...input, direction: 'credit', kind: 'refund' }),
    tryDebitWithAutoTopUp: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const store = await host.use()
      return host.withLock(`credits:${input.accountId}`, async () => {
        const existing = await store.getLedger(input.idempotencyKey)
        if (existing) return ledgerResult(existing, true)
        const account = await store.getAccount(input.accountId)
        if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
        if (account.creditsBalance >= input.amount) return host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
        if (!account.autoPurchaseExtraCredits) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_DISABLED' })
        if (account.cancelAtPeriodEnd) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'AUTO_TOP_UP_NOT_ALLOWED' })
        if (!account.planId) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        const plan = await store.getPlan(account.planId)
        if (!plan?.stripeTopUpPriceId || !plan.topUpPackAmountCents || !account.stripeCustomerId) {
          throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        }
        const shortfall = input.amount - account.creditsBalance
        const packs = Math.ceil(shortfall / plan.topUpPackCredits)
        const stripe = host.requireStripe()
        const paid = await stripe.payOffSession({
          customerId: account.stripeCustomerId,
          priceId: plan.stripeTopUpPriceId,
          quantity: packs,
          metadata: { accountId: account.accountId, kind: 'auto_top_up' },
          idempotencyKey: `topup:${input.idempotencyKey}`,
        })
        if (paid.status !== 'paid') throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_FAILED' })
        await host.mutateCredits({
          accountId: account.accountId,
          amount: packs * plan.topUpPackCredits,
          reason: 'auto_top_up',
          idempotencyKey: `topup-grant:${input.idempotencyKey}`,
          direction: 'credit',
          kind: 'topup',
          metadata: { invoiceId: paid.invoiceId, packs },
        })
        await store.insertPayment({ accountId: account.accountId, type: 'auto_top_up', amountCents: paid.amountCents, currency: plan.currency, providerObjectId: paid.invoiceId, planId: plan.id, channel: 'auto_top_up', metadata: { packs } })
        await store.audit({ accountId: account.accountId, action: 'auto_top_up_granted', payload: { packs, invoiceId: paid.invoiceId } })
        return host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
      })
    },
  }
}
