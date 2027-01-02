# `@thomasfosterau/effect-biz/invoicing`

Invoices and credit notes: what a company bills its customers, the tax on it, when it is due, and what it is in the company's own currency. Guide: [`docs/invoicing/`](../../../../docs/invoicing/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/invoicing/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs), and what an invoice is made of: `catalogue` (ids of what is billed), `party` (who is billed), `payment-terms` (the schedule), `ledger` (from `./LedgerLink`, which stays out of the barrel, and the types of `./InvoicePostings`) and `tax` (the calculation and its conversion). `./SalesLink` alone imports `sales`, and stays out of the barrel: everything else names a sales order only as a line's `source`. None of them imports it.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An issued invoice never changes** but to be credited, paid or voided, or to follow a customer who was merged. What it was issued with (customer, company, tax, schedule, rate, and the customer's account category) is on it, and is never read again from where it came from.
- **A number is taken only by `issue`**, last of what may refuse it and in its unit of work, so that there are no gaps. A voided invoice keeps its number.
- **Tax, terms and rate are of the invoice's own day.** A draft's are a preview for the day it was last changed.
- **Nothing is issued without a tax code for each line.** A draft may be.
- **Base-currency amounts come from `tax/Conversion`**, which adds up exactly. Never convert one of them again.
- **A credit note is for one invoice, and all of them never come to more than it.** Its amounts come from `tax/Crediting`, at the invoice's own rates, never from `Taxes` or `ExchangeRates`. Issuing or voiding one writes the invoice's `credited` in the same unit of work: that write is the guard between two at once.
- **Issuing never posts.** It asks the `InvoicePostings` port whether the ledger would take the invoice, last before the number, and the subscriber in `./LedgerLink` posts it after the event. What the two look up is one function (`partsOf`), so that they cannot differ.
- **One journal for each document**, keyed by its kind and id, and its opposite once it is voided. A credit note's is an invoice's the other way round. Its amounts are those of `base`, never worked out again.
- **A request has one invoice**, held by its `requestKey`, which a provider keeps unique in the tenant, archived and voided ones included. Giving one takes the `raise` action, and a draft that has one is never restored.
- **An order is told of an invoice by another subscriber than the one that issues it**, and by how the invoice is now, not by its event alone.
- **A return has one credit note for each invoice**, by the same kind of key. What to credit is worked out from the return, the invoices and their credit notes as they are now, so a return that is heard of before its invoice is credited after it.
- **Nothing here decides that an invoice is paid.** What keeps the payments says so with `Invoices.recordPaid`, for which it needs the `record-paid` action: receivables do, from `packages/orm`.
- **An event carries ids, days and amounts**, never a name, a description or other personal data.
- **A printed invoice says what was issued** (`InvoiceDocument`): nothing of its credit notes, its source, its accounts or who issued it, and it is the same each time it is printed.
- **A method added to `Invoices` or `CreditNotes` goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Invoice** — what a company bills a customer. It is a **draft** until it is **issued**, and may then be **voided**: taken back whole.
- **Credit note** — what is taken off an invoice again. Its lines have the ids of the invoice's lines that they credit.
- **Credited** — what an invoice's issued credit notes come to, with the tax.
- **Line** — one thing billed, and what it comes to.
- **Source** — the line of another document, such as a sales order, that a line bills.
- **Request key** — what an invoice was raised for, such as an order's request.
- **Issuer** — the company, as it was on the day.
- **Base** — what the invoice comes to in the company's own currency.
- **Posting** — how far an invoice is in the ledger: waiting, posted or refused.
