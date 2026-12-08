# Buyer

`payvora/buyer` is an HTTP client for the merchant guest API: services, quotes, orders, Checkout, SPT, MPP, result, and refund.

`payvora buy <action> --base-url <url>` uses that client. Actions: `services`, `plans`, `capabilities`, `quote`, `order`, `status`, `checkout`, `spt`, `mpp`, `result`, `refund`, `cancel`, `receipt`, `pack`, and `plan`.

Pass the order access token with `--access-token` or `PAYVORA_ORDER_ACCESS_TOKEN`. Pass an SPT with `--token` or `PAYVORA_SPT_TOKEN`. Pass an MPP credential with `--credential` or `PAYVORA_PAYMENT_CREDENTIAL`. The CLI does not log those values.

`pack` and `plan` send `--account-token`. The host `authenticate` callback maps that bearer to `accountId`. Plans and credit packages are not guest purchases. `cancel` is for an unpaid or failed order. The access token has no expiry.

Owner portal and admin routes stay on the host session. They are not buyer commands.
