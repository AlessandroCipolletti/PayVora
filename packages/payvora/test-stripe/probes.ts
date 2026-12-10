import { suiteAddress } from './address.js'
import { listStripe, redact, stripeCall } from './safety.js'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import type { ProbeName } from './types.js'

export interface ProbeResult {
  name: ProbeName
  ok: boolean
  reason: string
}

export async function runProbes(fetchImpl: typeof fetch, secretKey: string): Promise<ProbeResult[]> {
  const tax = await taxProbe(fetchImpl, secretKey)
  const banks = await bankProbe(fetchImpl, secretKey)
  const spt = await sptProbe(fetchImpl, secretKey)
  const mpp: ProbeResult = { name: 'mpp-access', ok: false, reason: 'Stripe does not document a test-mode MPP challenge and receipt' }
  const results = [tax, banks, spt, mpp].map((probe) => ({ ...probe, reason: redact(probe.reason, secretKey) }))
  for (const probe of results) {
    const state = probe.ok ? 'ready' : 'skip'
    console.log(`probe ${probe.name}: ${state}${probe.ok ? '' : ` — ${probe.reason}`}`)
  }
  return results
}

async function taxProbe(fetchImpl: typeof fetch, secretKey: string): Promise<ProbeResult> {
  const settings = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'GET', '/v1/tax/settings')
  if (!settings.ok) {
    return { name: 'tax', ok: false, reason: errorText(settings.json, settings.status) }
  }
  const headOffice = settings.json?.head_office?.address
  if (settings.json?.status !== 'active' || !headOffice) {
    return { name: 'tax', ok: false, reason: `Stripe Tax status is ${String(settings.json?.status ?? 'missing')} and a head office address is required` }
  }
  let rows: Array<Record<string, unknown>> = []
  try {
    rows = await listStripe(fetchImpl, secretKey, STRIPE_API_VERSION, '/v1/tax/registrations')
  } catch (error) {
    return { name: 'tax', ok: false, reason: error instanceof Error ? error.message : 'Stripe Tax registrations could not be read' }
  }
  const covered = rows.some((row: Record<string, unknown>) => registrationCovers(row))
  if (!covered) {
    return { name: 'tax', ok: false, reason: `no active registration covers ${suiteAddress.country}-${suiteAddress.state}` }
  }
  return { name: 'tax', ok: true, reason: '' }
}

function registrationCovers(registration: Record<string, unknown>): boolean {
  if (registration.status !== 'active') {
    return false
  }
  if (String(registration.country ?? '').toUpperCase() !== suiteAddress.country) {
    return false
  }
  if (suiteAddress.country !== 'US') {
    return true
  }
  const options = registration.country_options as { us?: { state?: string } } | undefined
  return String(options?.us?.state ?? '').toUpperCase() === suiteAddress.state
}

async function bankProbe(fetchImpl: typeof fetch, secretKey: string): Promise<ProbeResult> {
  let rows: Array<{ customer_balance?: { available?: boolean } }> = []
  try {
    rows = await listStripe(fetchImpl, secretKey, STRIPE_API_VERSION, '/v1/payment_method_configurations')
  } catch (error) {
    return { name: 'bank-transfers', ok: false, reason: error instanceof Error ? error.message : 'Customer cash balance could not be read' }
  }
  const available = rows.some((row: { customer_balance?: { available?: boolean } }) => row.customer_balance?.available === true)
  if (!available) {
    return { name: 'bank-transfers', ok: false, reason: 'customer cash balance is not available on a payment method configuration' }
  }
  return { name: 'bank-transfers', ok: true, reason: '' }
}

async function sptProbe(fetchImpl: typeof fetch, secretKey: string): Promise<ProbeResult> {
  const result = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'GET', '/v1/shared_payment/granted_tokens/spt_probe')
  if (result.ok) {
    return { name: 'spt-access', ok: true, reason: '' }
  }
  const code = String(result.json?.error?.code ?? '')
  const message = errorText(result.json, result.status)
  if (code === 'resource_missing') {
    return { name: 'spt-access', ok: true, reason: '' }
  }
  return { name: 'spt-access', ok: false, reason: message }
}

function errorText(json: any, status: number): string {
  const message = typeof json?.error?.message === 'string' ? json.error.message : ''
  const code = typeof json?.error?.code === 'string' ? json.error.code : ''
  return [code, message].filter(Boolean).join(': ') || `Stripe request failed (${status})`
}
