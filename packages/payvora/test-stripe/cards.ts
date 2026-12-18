const testing = 'https://docs.stripe.com/testing'
const cashBalance = 'https://docs.stripe.com/api/cash_balance_transactions/fund_cash_balance'

export interface TestCard {
  id: string
  number?: string
  token?: string
  paymentMethod?: string
  evidence?: string
  source: string
}

// Instruments below are copied from the Stripe testing page and the cash-balance test helper.
export const cards = {
  success: { id: 'success', number: '4242424242424242', token: 'tok_visa', paymentMethod: 'pm_card_visa', source: testing },
  threeDSecure: { id: 'threeDSecure', number: '4000000000003220', token: 'tok_threeDSecure2Required', source: testing },
  attachThenDecline: { id: 'attachThenDecline', number: '4000000000000341', token: 'tok_chargeCustomerFail', source: testing },
  insufficientFunds: { id: 'insufficientFunds', number: '4000000000009995', token: 'tok_chargeDeclinedInsufficientFunds', source: testing },
  genericDecline: { id: 'genericDecline', number: '4000000000000002', token: 'tok_chargeDeclined', source: testing },
  dispute: { id: 'dispute', number: '4000000000000259', paymentMethod: 'pm_card_createDispute', source: testing },
  prepaid: { id: 'prepaid', number: '5105105105105100', token: 'tok_mastercard_prepaid', source: testing },
  secondFingerprint: { id: 'secondFingerprint', number: '5555555555554444', source: testing },
  cashBalanceFund: { id: 'cashBalanceFund', source: cashBalance },
  winningDisputeEvidence: { id: 'winningDisputeEvidence', evidence: 'winning_evidence', source: testing },
  losingDisputeEvidence: { id: 'losingDisputeEvidence', evidence: 'losing_evidence', source: testing },
} as const satisfies Record<string, TestCard>
