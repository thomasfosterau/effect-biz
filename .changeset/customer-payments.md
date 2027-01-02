---
"@thomasfosterau/effect-biz": minor
---

Record what customers paid and were paid back. `receivables/CustomerPayments` records a payment or a refund, sets it against what it is for, and takes it back; one with an external key is recorded once. `receivables/LedgerLink` posts them to the general ledger, with the exchange differences, whose purposes are in the new `ledger/ExchangeAccounts`. An account mapping rule may depend on a `paymentMethod`. An invoice says the day it was paid (`paidOn`), with the events `invoicing.invoice.paid` and `invoicing.invoice.unpaid`, once `Invoices.recordPaid` has said so, which `effect-biz-orm/receivables/InvoicingLink.tellInvoices` has it do.
