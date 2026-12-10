import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Locator, type Page } from 'playwright'
import { suiteAddress } from './address.js'
import { checkoutActions, checkoutFields, threeDSecureSelectors, type CheckoutAction, type CheckoutField } from './checkout-selectors.js'
import { deliverUntil, waitForCheckoutPaid } from './scenario-kit.js'
import type { ScenarioContext } from './types.js'

const FIELD_TIMEOUT_MS = 30_000
const OPTIONAL_TIMEOUT_MS = 3_000
const CHALLENGE_TIMEOUT_MS = 60_000

export async function completeHostedCheckout(ctx: ScenarioContext, input: {
  scenarioId: string
  sessionId: string
  url: string
  cardNumber: string
  promotionCode?: string
  taxId?: string
  threeDSecure?: boolean
}, ready: () => Promise<boolean>): Promise<void> {
  await payHostedCheckout({
    scenarioId: input.scenarioId,
    url: input.url,
    email: `buyer.${input.scenarioId}.${ctx.runId.replace(/[^a-z0-9]/gi, '').slice(0, 12)}@example.com`,
    cardNumber: input.cardNumber,
    promotionCode: input.promotionCode,
    taxId: input.taxId,
    threeDSecure: input.threeDSecure,
    waitUntilPaid: () => waitForCheckoutPaid(ctx, input.sessionId),
  })
  await deliverUntil(ctx, ready)
}

async function payHostedCheckout(input: {
  scenarioId: string
  url: string
  email: string
  cardNumber: string
  promotionCode?: string
  taxId?: string
  threeDSecure?: boolean
  waitUntilPaid: () => Promise<void>
}): Promise<void> {
  assertHostedCheckoutUrl(input.url)
  const browser = await launchChromium()
  const page = await browser.newPage()
  try {
    await page.goto(input.url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await writeField(page, checkoutFields.email, input.email)
    await clickIfPresent(page, checkoutActions.card)
    await writeField(page, checkoutFields.cardNumber, input.cardNumber)
    await writeField(page, checkoutFields.cardExpiry, '12 / 34')
    await writeField(page, checkoutFields.cardCvc, '123')
    await writeField(page, checkoutFields.cardholderName, 'Payvora Test')
    await chooseField(page, checkoutFields.billingCountry, ['US', 'United States'])
    await writeField(page, checkoutFields.addressLine1, suiteAddress.line1)
    await writeField(page, checkoutFields.city, suiteAddress.city)
    await chooseField(page, checkoutFields.state, [suiteAddress.state, 'New Jersey'])
    await writeField(page, checkoutFields.postalCode, suiteAddress.postalCode)
    if (input.promotionCode) {
      await press(page, checkoutActions.addPromotionCode)
      await writeField(page, checkoutFields.promotionCode, input.promotionCode)
      await press(page, checkoutActions.applyPromotionCode)
      await waitForAppliedCode(page, input.promotionCode)
    }
    if (input.taxId) {
      const existing = await findField(page, checkoutFields.taxId, OPTIONAL_TIMEOUT_MS)
      if (!existing) {
        await press(page, checkoutActions.addTaxId)
      }
      const type = await findField(page, checkoutFields.taxIdType, OPTIONAL_TIMEOUT_MS)
      if (type) {
        await chooseLocator(type, ['us_ein', 'United States EIN', 'US EIN'], checkoutFields.taxIdType.id)
      }
      await writeField(page, checkoutFields.taxId, input.taxId)
      const business = await findField(page, checkoutFields.businessName, 10_000)
      if (business) {
        await fillLocator(business, 'Payvora Test')
      }
    }
    await press(page, checkoutActions.submit)
    if (input.threeDSecure) {
      await completeThreeDSecure(page)
    }
    await input.waitUntilPaid()
  } catch (error) {
    await captureFailure(page, input.scenarioId)
    throw error
  } finally {
    await browser.close().catch(() => undefined)
  }
}

async function writeField(page: Page, field: CheckoutField, value: string): Promise<void> {
  const target = await requireField(page, field)
  await fillLocator(target, value)
}

async function chooseField(page: Page, field: CheckoutField, choices: string[]): Promise<void> {
  const target = await requireField(page, field)
  await chooseLocator(target, choices, field.id)
}

async function chooseLocator(target: Locator, choices: string[], id: string): Promise<void> {
  const tag = await target.evaluate((node) => node.tagName).catch(() => '')
  if (tag === 'SELECT') {
    let last: unknown
    for (const choice of choices) {
      try {
        await target.selectOption(choice)
        return
      } catch (error) {
        last = error
      }
    }
    throw last instanceof Error ? last : new Error(`Checkout field ${id} was not found. Update checkout-selectors.ts`)
  }
  await fillLocator(target, choices[choices.length - 1] ?? choices[0] ?? '')
}

async function waitForAppliedCode(page: Page, code: string): Promise<void> {
  const deadline = Date.now() + FIELD_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (await page.getByText(code, { exact: true }).first().isVisible().catch(() => false)) {
      return
    }
    await page.waitForTimeout(250)
  }
  throw new Error('Checkout control promotionCode was not applied. Update checkout-selectors.ts')
}

async function fillLocator(target: Locator, value: string): Promise<void> {
  await target.click()
  await target.fill(value)
}

async function press(page: Page, action: CheckoutAction): Promise<void> {
  const found = await findAction(page, action, FIELD_TIMEOUT_MS)
  if (!found) {
    throw new Error(`Checkout control ${action.id} was not found. Update checkout-selectors.ts`)
  }
  await found.click()
}

async function clickIfPresent(page: Page, action: CheckoutAction): Promise<boolean> {
  const found = await findAction(page, action, OPTIONAL_TIMEOUT_MS)
  if (!found) {
    return false
  }
  await found.click()
  return true
}

async function requireField(page: Page, field: CheckoutField): Promise<Locator> {
  const found = await findField(page, field, FIELD_TIMEOUT_MS)
  if (!found) {
    throw new Error(`Checkout field ${field.id} was not found. Update checkout-selectors.ts`)
  }
  return found
}

async function findField(page: Page, field: CheckoutField, timeoutMs: number): Promise<Locator | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const css of field.css) {
      const found = page.locator(css).first()
      if (await found.isVisible().catch(() => false)) {
        return found
      }
    }
    for (const frame of field.frames) {
      const found = page.frameLocator(frame.frame).locator(frame.css).first()
      if (await found.isVisible().catch(() => false)) {
        return found
      }
    }
    if (field.label) {
      const labeled = page.getByLabel(field.label).first()
      if (await labeled.isVisible().catch(() => false)) {
        return labeled
      }
    }
    await page.waitForTimeout(250)
  }
  return null
}

async function findAction(page: Page, action: CheckoutAction, timeoutMs: number): Promise<Locator | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const css of action.css) {
      const found = page.locator(css).first()
      if (await found.isVisible().catch(() => false)) {
        return found
      }
    }
    const named = page.getByRole('button', { name: action.name }).first()
    if (await named.isVisible().catch(() => false)) {
      return named
    }
    await page.waitForTimeout(250)
  }
  return null
}

async function completeThreeDSecure(page: Page): Promise<void> {
  const deadline = Date.now() + CHALLENGE_TIMEOUT_MS
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const button = frame.locator(threeDSecureSelectors.complete).first()
      if (await button.isVisible().catch(() => false)) {
        await button.click()
        return
      }
      const named = frame.getByRole('button', { name: threeDSecureSelectors.completeName }).first()
      if (await named.isVisible().catch(() => false)) {
        await named.click()
        return
      }
    }
    const nested = page.frameLocator(threeDSecureSelectors.outerFrame).frameLocator(threeDSecureSelectors.innerFrame)
    const nestedButton = nested.locator(threeDSecureSelectors.complete).first()
    if (await nestedButton.isVisible().catch(() => false)) {
      await nestedButton.click()
      return
    }
    const nestedNamed = nested.getByRole('button', { name: threeDSecureSelectors.completeName }).first()
    if (await nestedNamed.isVisible().catch(() => false)) {
      await nestedNamed.click()
      return
    }
    await page.waitForTimeout(500)
  }
  throw new Error('Checkout field threeDSecure was not found. Update checkout-selectors.ts')
}

async function captureFailure(page: Page, scenarioId: string): Promise<void> {
  const parts = [page.url(), await page.content().catch(() => '')]
  for (const frame of page.frames()) {
    parts.push(await frame.content().catch(() => ''))
  }
  if (containsKey(parts.join('\n'))) {
    return
  }
  const directory = join(dirname(fileURLToPath(import.meta.url)), 'screenshots')
  mkdirSync(directory, { recursive: true })
  await page.screenshot({ path: join(directory, `${scenarioId}-${Date.now()}.png`), fullPage: true }).catch(() => undefined)
}

export function testCardNumber(card: { number?: string }): string {
  if (!card.number) {
    throw new Error('The test card has no number')
  }
  return card.number
}

function assertHostedCheckoutUrl(url: string): void {
  if (containsKey(url)) {
    throw new Error('Refusing to open a Checkout URL that contains the test key')
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('Checkout did not return a hosted page')
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'checkout.stripe.com') {
    throw new Error('Checkout did not return a hosted page')
  }
}

async function launchChromium() {
  try {
    return await chromium.launch({ headless: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('Executable doesn\'t exist') || message.includes('Please run the following command')) {
      throw new Error('Chromium is not installed. Run pnpm exec playwright install chromium')
    }
    throw error
  }
}

function containsKey(value: string): boolean {
  const key = process.env.PAYVORA_STRIPE_TEST_KEY ?? ''
  if (key && value.includes(key)) {
    return true
  }
  return /\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+/.test(value)
}
