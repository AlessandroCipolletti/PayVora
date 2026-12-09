export function subscriptionPeriodEndUnix(subscription: {
  current_period_end?: number | null
  items?: { data?: Array<{ current_period_end?: number | null }> }
}): number {
  const top = Number(subscription.current_period_end ?? 0)
  if (Number.isFinite(top) && top > 0) return top
  const item = Number(subscription.items?.data?.[0]?.current_period_end ?? 0)
  if (Number.isFinite(item) && item > 0) return item
  return 0
}

export function paidPeriodEndUnix(interval: string | undefined, nowMs: number): number {
  const seconds = interval === 'year' ? 365 * 24 * 60 * 60 : 30 * 24 * 60 * 60
  return Math.floor(nowMs / 1000) + seconds
}

export function addCalendarMonths(iso: string, months: number): string {
  const date = new Date(iso)
  const day = date.getUTCDate()
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target.toISOString()
}
