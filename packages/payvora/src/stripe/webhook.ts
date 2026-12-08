import { createHmac, timingSafeEqual } from 'node:crypto'
import { PayvoraError } from '../errors.js'
import type { StripeEvent } from './types.js'

export function signStripeHeader(secret: string, payload: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
  return `t=${timestamp},v1=${digest}`
}

export function verifyStripeSignature(secret: string, payload: string, header: string, toleranceSec = 300, nowMs = Date.now()): void {
  const parts = new Map(header.split(',').map((part) => {
    const index = part.indexOf('=')
    return [part.slice(0, index), part.slice(index + 1)] as const
  }))
  const timestamp = Number(parts.get('t'))
  const actual = parts.get('v1') ?? ''
  if (!timestamp || !actual) throw new PayvoraError('WEBHOOK_SIGNATURE_INVALID')
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSec) throw new PayvoraError('WEBHOOK_SIGNATURE_INVALID', { reason: 'tolerance' })
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
  const left = Buffer.from(expected)
  const right = Buffer.from(actual)
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new PayvoraError('WEBHOOK_SIGNATURE_INVALID')
  }
}

export function parseStripeEvent(payload: string): StripeEvent {
  const parsed = JSON.parse(payload) as StripeEvent
  if (!parsed?.id || !parsed.type || !parsed.data?.object) {
    throw new PayvoraError('INVALID_INPUT', {}, 'Webhook payload is not a Stripe event')
  }
  return parsed
}
