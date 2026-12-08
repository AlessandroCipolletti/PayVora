# Troubleshooting

- `MIGRATION_REQUIRED`: run `payvora migrate`. Import does not migrate.
- `LIVE_MODE_NOT_AUTHORIZED`: live Checkout and sync stay off until `PAYVORA_LIVE_AUTHORIZED=true`.
- `CHANNEL_CONFLICT`: the order already has an `attempting` or `processing` attempt on another channel.
- `PAYMENT_PENDING`: retry the same attempt. Reconcile does not expire a `processing` attempt.
- `CHANNEL_UNAVAILABLE`: the channel is off, or MPP has no business profile.
- Guest Checkout cannot be cancelled before the 15-minute stale window. Use `payvora reconcile --apply`.
- Do not log access tokens, shared payment tokens, or Payment credentials.
