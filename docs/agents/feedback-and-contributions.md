# Feedback

File a GitHub issue on the Payvora repository. Do not patch `node_modules` and do not change a host application in this repository.

Include the Payvora version, the command you ran (`doctor`, `migrate status`, or the recipe id), and the error code. Omit Stripe secrets, webhook secrets, database URLs with passwords, order access tokens, and payment credentials.

Agents that integrate Payvora should follow `llms.txt` and stop when a capability is `unsupported`.
