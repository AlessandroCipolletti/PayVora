const key = process.env.PAYVORA_STRIPE_TEST_KEY
if (!key) {
  console.log('skipped: PAYVORA_STRIPE_TEST_KEY is not set')
  process.exit(0)
}

const response = await fetch('https://api.stripe.com/v1/balance', {
  headers: { Authorization: `Bearer ${key}` },
})
if (!response.ok) {
  console.error(`stripe test mode request failed (${response.status})`)
  process.exit(1)
}
console.log('stripe test mode reachable')
