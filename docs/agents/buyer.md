# Buyer

`payvora/buyer` is an HTTP client for the merchant guest API: services, quotes, orders, Checkout, SPT, MPP, result, and refund.

`payvora buy <action> --base-url <url>` uses that client. Actions: `services`, `capabilities`, `quote`, `order`, `status`, `checkout`, `spt`, `mpp`, `result`, `refund`.

Pass the order access token with `--access-token` or `PAYVORA_ORDER_ACCESS_TOKEN`. Pass an SPT with `--token` or `PAYVORA_SPT_TOKEN`. Pass an MPP credential with `--credential` or `PAYVORA_PAYMENT_CREDENTIAL`. The CLI does not log those values.

Owner subscription, portal, and admin calls are not buyer commands. The host authenticates those routes.
