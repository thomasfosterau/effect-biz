---
"@thomasfosterau/effect-biz": minor
---

Credit invoices. `invoicing/CreditNotes` drafts, issues and voids credit notes for an invoice, in whole or by line, quantity or amount, and never for more than is left of it. They have the invoice's own tax rates and exchange rate, are numbered without gaps, and are posted to the ledger by `invoicing/LedgerLink`. An invoice's `credited` is what they come to, and it can't be voided while it has one. `tax/Crediting` is the arithmetic, for any document. What provides `Invoices` to the HTTP and RPC handlers, or to `LedgerLink.postInvoices`, now provides `CreditNotes` too.
