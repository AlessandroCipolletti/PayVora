# 0016. Negative credit debt tracking

Credit debt records credits that a clawback could not recover because they were already spent.

## Decision

- `allowNegativeCreditBalance` defaults to false. Clawbacks keep the existing zero floor until a host turns it on.
- When it is on, a refund, a lost dispute, or a voucher revocation zeros the matching unspent lots and adds the unrecovered integer shortfall to `credit_debt`.
- The next credit grant repays that debt before minting a new lot. `blockDebitWhenInDebt` defaults to true and refuses debits and new holds while debt remains.
- `admin.forgiveCreditDebt` reduces the debt without minting credits. Payvora does not invoice the debt in cash.
- `getBalance` reports `debt` and `netAvailable`.

## Consequences

Schema 17 is required. Debt stays a non-negative integer on the account. The available lot balance never goes below zero.
