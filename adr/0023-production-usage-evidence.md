# 0023. Production usage evidence

Checked on 10 December 2026.

## Decision

A `productionUsage` entry names a real project and a public URL. The owner adds the entry, or the author links the owner's consent. `relationship` is `maintainer` or `third_party`, and it is always disclosed.

An entry does not include testimonials, quotes, logos, revenue, or volume unless the owner supplies them and approves publication.

`verification.lastVerified` is written only by the verification workflow. A human leaves it null when adding an entry. A failed check never removes or edits an entry. A human removes an entry when the project stops running Payvora.

Production evidence does not replace `tested`. `tested` still means an automated test in this repository covers the flag. `stripeTestModeSuite` records the Stripe test-mode suite. Live mode and live MPP eligibility are not claimed. `hostedControlPlane` stays `unsupported`.

Payvora was extracted from Boostrad's billing code. See [ADR 0002](0002-boostrad-billing-as-reference.md).

## Consequences

The capability manifest records `productionUsage`, the derived `productionVerified` view, and `maintenance`. Each project id is the project name in lower case. README regions are generated from that manifest. A feature absent from `productionVerified` is information for an integrating agent, not a stop. An entry includes every feature its selected features require.
