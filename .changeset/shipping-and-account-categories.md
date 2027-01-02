---
"@thomasfosterau/effect-biz": minor
---

Say on a customer's profile how their orders are shipped, and on a customer's or supplier's what they are in the accounts. A sales order takes the profile's `shippingMethod` unless it says otherwise. An invoice, a credit note and a bill keep the profile's `accountCategory`, as does the payable of a bill, or of another document that `PayableRecorder` is told it for, and a rule of the company's account mapping may depend on it, as the new fact `partyCategory`: what related companies owe, for example, can have a receivable account of its own. A customer's payment keeps the category too, as does each receivable, so `receivables/LedgerLink` takes a payment off the account that its invoice was posted to. `AccountMapping.factOf` makes the facts of a value that may not be known. The importers of customers' and suppliers' terms have columns for both.
