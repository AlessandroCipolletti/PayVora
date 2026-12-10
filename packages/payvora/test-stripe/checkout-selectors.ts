/**
 * Selectors for the hosted Checkout page at checkout.stripe.com.
 * When Stripe changes that page, update the lists in this file and rerun the checkout-ui tier.
 * css matches elements on the page and is tried first. frames matches an input inside a Stripe iframe.
 * label is the accessible name and is the fallback. The first match wins.
 */

export interface CheckoutField {
  id: string
  css: string[]
  frames: Array<{ frame: string; css: string }>
  label?: RegExp
}

export interface CheckoutAction {
  id: string
  css: string[]
  name: RegExp
}

export const checkoutFields = {
  email: field('email', ['#email', 'input[name="email"]'], /email/i),
  cardNumber: field('cardNumber', ['#cardNumber', 'input[name="cardNumber"]', 'input[autocomplete="cc-number"]'], /card number/i, [
    { frame: 'iframe[title="Secure card number input frame"]', css: 'input[name="cardnumber"], input[autocomplete="cc-number"], input' },
  ]),
  cardExpiry: field('cardExpiry', ['#cardExpiry', 'input[name="cardExpiry"]', 'input[autocomplete="cc-exp"]'], /expiration|expiry/i, [
    { frame: 'iframe[title="Secure expiration date input frame"]', css: 'input[name="exp-date"], input[autocomplete="cc-exp"], input' },
  ]),
  cardCvc: field('cardCvc', ['#cardCvc', 'input[name="cardCvc"]', 'input[autocomplete="cc-csc"]'], /security code|cvc/i, [
    { frame: 'iframe[title="Secure CVC input frame"]', css: 'input[name="cvc"], input[autocomplete="cc-csc"], input' },
  ]),
  cardholderName: field('cardholderName', ['#billingName', 'input[name="billingName"]'], /cardholder name/i),
  billingCountry: field('billingCountry', ['#billingCountry', 'select[name="billingCountry"]'], /country or region|country/i),
  addressLine1: field('addressLine1', ['#billingAddressLine1', 'input[name="billingAddressLine1"]', 'input[name="billing_address_line1"]'], /address line 1/i),
  city: field('city', ['#billingLocality', 'input[name="billingLocality"]'], /^city$/i),
  state: field('state', ['#billingAdministrativeArea', 'select[name="billingAdministrativeArea"]'], /^state$/i),
  postalCode: field('postalCode', ['#billingPostalCode', 'input[name="billingPostalCode"]'], /zip|postal/i),
  promotionCode: field('promotionCode', ['#promotionCode', 'input[name="promotionCode"]', 'input[name="promotion_code"]'], /promotion code/i),
  taxIdType: field('taxIdType', ['#taxIdType', 'select[name="taxIdType"]'], /tax id type|id type/i),
  taxId: field('taxId', ['#taxId', 'input[name="taxId"]', 'input[name="tax_id"]'], /tax id/i),
  businessName: field('businessName', ['#businessName', 'input[name="businessName"]'], /business name|legal name/i),
} satisfies Record<string, CheckoutField>

export const checkoutActions = {
  card: action('card', ['[data-testid="card-accordion-item"]'], /^card$/i),
  addPromotionCode: action('addPromotionCode', ['[data-testid="promotion-code-field-button"]'], /add promotion code/i),
  applyPromotionCode: action('applyPromotionCode', ['[data-testid="promotion-code-field-apply-button"]'], /^apply$/i),
  addTaxId: action('addTaxId', ['[data-testid="tax-id-form-button"]'], /add tax id|purchasing as a business/i),
  submit: action('submit', ['button.SubmitButton', 'button[type="submit"]'], /pay|subscribe|start trial/i),
} satisfies Record<string, CheckoutAction>

export const threeDSecureSelectors = {
  outerFrame: 'iframe[name^="__privateStripeFrame"]',
  innerFrame: 'iframe#challengeFrame, iframe[name="acsFrame"]',
  complete: '#test-source-authorize-3ds',
  completeName: /complete authentication|^complete$/i,
}

function field(id: string, css: string[], label: RegExp, frames: CheckoutField['frames'] = []): CheckoutField {
  return { id, css, frames, label }
}

function action(id: string, css: string[], name: RegExp): CheckoutAction {
  return { id, css, name }
}
