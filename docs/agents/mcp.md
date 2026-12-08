# MCP

`payvora mcp` serves the in-process tool server on stdin and stdout.

Tools: `list_plans`, `list_credit_packages`, `list_one_time_prices`, `list_services`, `describe_service`, `get_payment_options`, `create_quote`, `create_order`, `get_order_status`, `pay_order`, `get_result`, `request_refund`.

`pay_order` returns a Checkout URL. It does not accept card numbers, shared payment tokens, or Payment credentials. Do not add those fields to tool arguments or descriptions.

Runtime buyers that already hold a token should call the merchant HTTP API or `payvora buy`, not MCP.
