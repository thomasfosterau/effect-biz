---
"@thomasfosterau/effect-biz": minor
---

Post invoices to the general ledger. `invoicing/LedgerLink` records a journal of what the customer owes, what was sold and the tax on it once an invoice is issued, and takes it back when it is voided. Issuing refuses an invoice that the company has no accounts for, and `Invoices.posting` says whether one is waiting, posted or refused. A provider of invoices asks for `InvoicePostings`; `InvoicePostings.layerNone` is for a host that posts nothing. `ledger/JournalLines` turns what a module posts into a journal's lines.
