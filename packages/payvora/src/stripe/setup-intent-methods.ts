import { PayvoraError } from '../errors.js'

const PAYMENT_METHOD_TYPE = /^[a-z][a-z0-9_]{0,63}$/
const MAX_PAYMENT_METHOD_TYPES = 20

/**
 * Host-chosen Stripe payment method types for a SetupIntent.
 * `undefined` means the caller omitted the list, so Stripe should use the Dashboard methods.
 * An empty list is invalid. Duplicates are removed. Tokens must already be lowercase Stripe type ids.
 */
export function normalizeAllowedPaymentMethodTypes(value: readonly string[] | undefined): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PAYMENT_METHOD_TYPES) {
    throw invalidAllowedPaymentMethodTypes()
  }
  const seen = new Set<string>()
  const types: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !PAYMENT_METHOD_TYPE.test(item)) {
      throw invalidAllowedPaymentMethodTypes()
    }
    if (seen.has(item)) continue
    seen.add(item)
    types.push(item)
  }
  if (types.length === 0) {
    throw invalidAllowedPaymentMethodTypes()
  }
  return types
}

function invalidAllowedPaymentMethodTypes(): PayvoraError {
  return new PayvoraError(
    'INVALID_INPUT',
    { field: 'allowedPaymentMethodTypes' },
    'allowedPaymentMethodTypes must be a non-empty list of Stripe payment method types such as card or sepa_debit.',
  )
}
