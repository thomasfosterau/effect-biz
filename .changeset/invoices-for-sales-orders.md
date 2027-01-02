---
"@thomasfosterau/effect-biz": minor
---

Raise the invoices that sales orders ask for. `invoicing/SalesLink` has subscribers that draft an invoice for each request, issue it, and tell the order its number, or that there is none. Invoices and credit notes have a `requestKey`, which no two share, so that what they are raised for is billed once. Giving one takes the new `invoice:raise` or `credit-note:raise` action.
