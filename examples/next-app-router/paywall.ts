// Feature set: all
import { payvora } from './host.ts'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
}

export async function paywallResponse(): Promise<Response> {
  const plans = await payvora.catalog.listPublicPlans()
  const packs = await payvora.catalog.listCreditPackages(true)
  const offers = await payvora.catalog.listOneTimePrices(true)
  const planItems = plans.map((plan) => `<li>${escapeHtml(plan.name)} <span>(${escapeHtml(plan.slug)})</span></li>`).join('')
  const packItems = packs.map((pack) => `<li>${escapeHtml(String(pack.name))} <span>(${escapeHtml(String(pack.slug))})</span></li>`).join('')
  const offerItems = offers.map((offer) => `<li>${escapeHtml(String(offer.name))} <span>(${escapeHtml(String(offer.slug))})</span></li>`).join('')
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Payvora catalog</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; color: #1a1a1a; background: #fff; }
    a:focus-visible { outline: 2px solid #1a1a1a; outline-offset: 2px; }
    .skip { position: absolute; left: -999px; top: 0; }
    .skip:focus { left: 1rem; top: 1rem; background: #fff; padding: 0.5rem; }
    main { max-width: 40rem; margin: 0 auto; padding: 2rem 1rem; }
    h1 { font-size: 1.75rem; }
    h2 { font-size: 1.15rem; margin-top: 2rem; }
  </style>
</head>
<body>
  <a class="skip" href="#catalog">Skip to catalog</a>
  <main id="catalog">
    <h1>Catalog</h1>
    <p>Placeholder prices from the starter seed. Replace them before live charges.</p>
    <h2>Plans</h2>
    <ul>${planItems}</ul>
    <h2>Credit packages</h2>
    <ul>${packItems}</ul>
    <h2>One-time prices</h2>
    <ul>${offerItems}</ul>
  </main>
</body>
</html>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
}
