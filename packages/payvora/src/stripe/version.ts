export const STRIPE_API_VERSION = '2026-11-18.endive'

const STRIPE_API_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}\.[a-z]+$/

export function isStripeApiVersion(value: string): boolean {
  return STRIPE_API_VERSION_PATTERN.test(value) && !value.endsWith('.preview')
}
