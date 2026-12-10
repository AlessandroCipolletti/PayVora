import { effectiveTaxBehavior, type ResolvedTax } from '../../config.js'
import { sumAmountList } from '../../stripe/tax.js'

export type TaxStatus = 'taxed' | 'untaxed' | 'not_applicable' | 'unknown'
export type TaxTreatment = 'included' | 'added_at_checkout' | 'none'

export interface TaxRecord {
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  totalMinor: number | null
  taxBehavior: string | null
  taxStatus: TaxStatus
  taxEstimated: boolean
}

export interface TaxEventData {
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  totalMinor: number | null
  taxBehavior: string | null
  taxStatus: TaxStatus
}

export function taxTreatmentFor(tax: ResolvedTax, behavior?: string | null): TaxTreatment {
  const effective = effectiveTaxBehavior(tax, behavior)
  if (!effective) {
    return 'none'
  }
  if (effective === 'inclusive') {
    return 'included'
  }
  return 'added_at_checkout'
}

export function taxEventData(record: Pick<TaxRecord, 'subtotalMinor' | 'discountMinor' | 'taxMinor' | 'totalMinor' | 'taxBehavior' | 'taxStatus'>): TaxEventData {
  return {
    subtotalMinor: record.subtotalMinor,
    discountMinor: record.discountMinor,
    taxMinor: record.taxMinor,
    totalMinor: record.totalMinor,
    taxBehavior: record.taxBehavior,
    taxStatus: record.taxStatus,
  }
}

export function storedTax(record: TaxRecord) {
  return {
    subtotalMinor: record.subtotalMinor,
    discountMinor: record.discountMinor,
    taxMinor: record.taxMinor,
    totalMinor: record.totalMinor,
    taxBehavior: record.taxBehavior,
    taxStatus: record.taxStatus,
    taxEstimated: record.taxEstimated,
  }
}

export function readTaxStatus(value: unknown): TaxStatus {
  if (value === 'taxed' || value === 'untaxed' || value === 'not_applicable' || value === 'unknown') {
    return value
  }
  return 'unknown'
}

export function machineChargeTax(amountMinor: number, tax: ResolvedTax): TaxRecord {
  return {
    subtotalMinor: amountMinor,
    discountMinor: 0,
    taxMinor: 0,
    totalMinor: amountMinor,
    taxBehavior: null,
    taxStatus: tax.mode === 'stripe_tax' ? 'untaxed' : 'not_applicable',
    taxEstimated: false,
  }
}

export function checkoutTax(session: { amount_subtotal?: number | null; amount_total?: number | null; total_details?: { amount_discount?: number | null; amount_tax?: number | null } | null }, tax: ResolvedTax, behavior: string | null | undefined, untaxed: boolean): TaxRecord {
  const total = numberOrNull(session.amount_total)
  const subtotal = numberOrNull(session.amount_subtotal) ?? total
  const details = session.total_details
  const calculated = details != null && typeof details === 'object'
  const discount = calculated ? Math.max(0, Number(details.amount_discount ?? 0)) : 0
  const amountTax = calculated ? Math.max(0, Number(details.amount_tax ?? 0)) : 0
  return classified(tax, behavior, untaxed, calculated, subtotal, discount, amountTax, total)
}

export function invoiceTax(invoice: {
  subtotal?: number | null
  discount?: number | null
  tax?: number | null
  total?: number | null
  amount_paid?: number | null
  amountPaid?: number | null
  total_discount_amounts?: unknown
  total_taxes?: unknown
  automatic_tax?: { enabled?: boolean; disabled_reason?: string | null } | null
  automaticTaxEnabled?: boolean
  automaticTaxDisabledReason?: string | null
}, tax: ResolvedTax, behavior: string | null | undefined, untaxedCode?: string | null): TaxRecord {
  const disabled = (invoice.automatic_tax?.enabled === false && invoice.automatic_tax.disabled_reason === 'requires_location_inputs') || (invoice.automaticTaxEnabled === false && invoice.automaticTaxDisabledReason === 'requires_location_inputs')
  const untaxed = Boolean(untaxedCode) || disabled
  const enabled = invoice.automatic_tax?.enabled === true || invoice.automaticTaxEnabled === true
  const subtotal = numberOrNull(invoice.subtotal)
  const discount = invoice.discount == null ? sumAmountList(invoice.total_discount_amounts) : Number(invoice.discount)
  const amountTax = invoice.tax == null ? sumAmountList(invoice.total_taxes) : Number(invoice.tax)
  const total = numberOrNull(invoice.total) ?? numberOrNull(invoice.amount_paid) ?? numberOrNull(invoice.amountPaid)
  return classified(tax, behavior, untaxed, enabled || untaxed, subtotal, discount, amountTax, total)
}

export function refundTaxAmount(chargedTaxMinor: number | null, chargedTotalMinor: number | null, refundAmount: number, stripeTax: number | null | undefined): { taxMinor: number; taxEstimated: boolean } {
  if (typeof stripeTax === 'number' && Number.isFinite(stripeTax)) {
    return { taxMinor: Math.max(0, Math.round(stripeTax)), taxEstimated: false }
  }
  const tax = chargedTaxMinor ?? 0
  const total = chargedTotalMinor ?? 0
  if (tax <= 0 || total <= 0) {
    return { taxMinor: 0, taxEstimated: true }
  }
  return { taxMinor: Math.min(tax, Math.round((tax * refundAmount) / total)), taxEstimated: true }
}

function classified(tax: ResolvedTax, behavior: string | null | undefined, untaxed: boolean, calculated: boolean, subtotal: number | null, discount: number, amountTax: number, total: number | null): TaxRecord {
  if (tax.mode !== 'stripe_tax') {
    return {
      subtotalMinor: subtotal,
      discountMinor: discount,
      taxMinor: 0,
      totalMinor: total,
      taxBehavior: null,
      taxStatus: 'not_applicable',
      taxEstimated: false,
    }
  }
  const effective = effectiveTaxBehavior(tax, behavior) ?? null
  if (untaxed) {
    return {
      subtotalMinor: subtotal,
      discountMinor: discount,
      taxMinor: 0,
      totalMinor: total,
      taxBehavior: effective,
      taxStatus: 'untaxed',
      taxEstimated: false,
    }
  }
  if (!calculated) {
    return {
      subtotalMinor: subtotal,
      discountMinor: discount,
      taxMinor: amountTax,
      totalMinor: total,
      taxBehavior: effective,
      taxStatus: 'unknown',
      taxEstimated: false,
    }
  }
  return {
    subtotalMinor: subtotal,
    discountMinor: discount,
    taxMinor: amountTax,
    totalMinor: total,
    taxBehavior: effective,
    taxStatus: 'taxed',
    taxEstimated: false,
  }
}

function numberOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  return value
}
