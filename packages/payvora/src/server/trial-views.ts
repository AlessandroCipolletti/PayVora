import type { TrialRow } from '../storage/rows.js'
import type { AccountTrialView, ActiveTrialSummary } from '../types/index.js'

/** Public trial row. Omits setup intent ids, payment method ids, card fingerprints, and card funding. */
export function accountTrialView(trial: TrialRow, targetPlanName: string | null): AccountTrialView {
  return {
    id: trial.id,
    accountId: trial.accountId,
    status: trial.status,
    targetPlanId: trial.targetPlanId,
    targetPlanName,
    targetInterval: trial.targetInterval,
    currency: trial.currency,
    trialCredits: trial.trialCredits,
    startsAt: trial.startsAt,
    endsAt: trial.endsAt,
    reminderSentAt: trial.reminderSentAt,
    chargeAttempts: trial.chargeAttempts,
    nextChargeAt: trial.nextChargeAt,
    lastDeclineCode: trial.lastDeclineCode,
    stepDownPlanId: trial.stepDownPlanId,
    autoChargeDiscountCode: trial.autoChargeDiscountCode,
    cancelReason: trial.cancelReason,
    hasPaymentMethod: Boolean(trial.paymentMethodId),
    createdAt: trial.createdAt,
    updatedAt: trial.updatedAt,
  }
}

/** Billing-view summary of an open trial. */
export function activeTrialSummary(view: AccountTrialView): ActiveTrialSummary {
  return {
    id: view.id,
    status: view.status,
    targetPlanId: view.targetPlanId,
    targetPlanName: view.targetPlanName,
    targetInterval: view.targetInterval,
    currency: view.currency,
    trialCredits: view.trialCredits,
    startsAt: view.startsAt,
    endsAt: view.endsAt,
    reminderSentAt: view.reminderSentAt,
    chargeAttempts: view.chargeAttempts,
    nextChargeAt: view.nextChargeAt,
    lastDeclineCode: view.lastDeclineCode,
    stepDownPlanId: view.stepDownPlanId,
    autoChargeDiscountCode: view.autoChargeDiscountCode,
    hasPaymentMethod: view.hasPaymentMethod,
  }
}
