---
"@thomasfosterau/effect-biz": minor
---

A purchase order's `paymentTerms` is the code of payment terms, `PaymentTerm.Code`, as a sales order's is, and is its supplier's unless the order says otherwise. **Breaking** for orders that hold something else there: a code is trimmed and at most 50 characters.
