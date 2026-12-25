---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-orm": minor
---

Add payment terms (#342). `payment-terms/PaymentTerms` keeps the terms that documents name by a code: days from the document or the end of its month, a day of a later month, instalments, and a percentage off for paying early. `PaymentTerm.schedule` works out the day and amount of each instalment. `effect-biz-orm/payment-terms/PaymentTerms` stores them.

Customer and supplier profiles, quotations and sales orders have `paymentTerms`, a code. A document's is its customer's unless it says otherwise. Run the new migrations of `party/Sql` and `sales/Sql`. **Breaking** for code that constructs `CustomerProfile`, `SupplierProfile`, `Quotation` or `SalesOrder` itself: give it `paymentTerms`.
