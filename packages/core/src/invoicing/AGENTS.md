# `@thomasfosterau/effect-biz/invoicing`

Invoices: what a company bills its customers, the tax on it, when it is due, and what it is in the company's own currency. Guide: [`docs/invoicing/`](../../../../docs/invoicing/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/invoicing/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs), and what an invoice is made of: `catalogue` (ids of what is billed), `party` (who is billed), `payment-terms` (the schedule), `ledger` (from `./LedgerLink`, which stays out of the barrel, and the types of `./InvoicePostings`) and `tax` (the calculation and its conversion). None of them imports it. It names a sales order only as a line's `source`, and never imports `sales`.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An issued invoice never changes** but to be voided, or to follow a customer who was merged. What it was issued with (customer, company, tax, schedule, rate) is on it, and is never read again from where it came from.
- **A number is taken only by `issue`**, last of what may refuse it and in its unit of work, so that there are no gaps. A voided invoice keeps its number.
- **Tax, terms and rate are of the invoice's own day.** A draft's are a preview for the day it was last changed.
- **Nothing is issued without a tax code for each line.** A draft may be.
- **Base-currency amounts come from `tax/Conversion`**, which adds up exactly. Never convert one of them again.
- **Issuing never posts.** It asks the `InvoicePostings` port whether the ledger would take the invoice, last before the number, and the subscriber in `./LedgerLink` posts it after the event. What the two look up is one function (`partsOf`), so that they cannot differ.
- **One journal for each invoice**, keyed by its id, and its opposite once it is voided. Its amounts are those of `base`, never worked out again.
- **An event carries ids, days and amounts**, never a name, a description or other personal data.
- **A method added to `Invoices` goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Invoice** — what a company bills a customer. It is a **draft** until it is **issued**, and may then be **voided**: taken back whole.
- **Line** — one thing billed, and what it comes to.
- **Source** — the line of another document, such as a sales order, that a line bills.
- **Issuer** — the company, as it was on the day.
- **Base** — what the invoice comes to in the company's own currency.
- **Posting** — how far an invoice is in the ledger: waiting, posted or refused.
