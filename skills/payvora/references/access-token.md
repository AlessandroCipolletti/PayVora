# Access token

`POST /v1/orders` returns `accessToken` on the first response only. Store it. Later status, result, pay, cancel, receipt, and refund calls send `Authorization: Bearer <token>`.

The token does not expire. A wrong token is `ORDER_NOT_FOUND`. Do not log the token. Do not put it in MCP tool descriptions as a shared payment token. The order token is not a card and not an SPT.

`GET /v1/orders/{id}/result` returns the body only after `fulfillmentStatus` is `succeeded`. Until then the code is `RESULT_NOT_READY`.
