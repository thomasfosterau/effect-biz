---
"@thomasfosterau/effect-biz": minor
---

Add tax. `tax/TaxCodes` keeps a company's tax codes, for sales or purchases, with their rates by date, and tells what is zero-rated from what is exempt. `tax/TaxSettings` says what code a line gets, by its tax category and by the customer's or supplier's treatment, and whether tax is rounded for each line or for the document. `tax/Taxes` works out the tax on a document of either, whose prices include it or not; `tax/Calculation` is the same as a pure function. `tax/SalesTax` fills sales' `TaxEstimates`, and `tax/TaxAccounts` says what tax is posted for. `effect-biz-orm/tax/Tax` stores the codes and the settings.

Customer and supplier profiles have a `taxTreatment`: run the party module's migration `0005_add_tax_treatment`. Account mappings may have the condition `taxCode`, the first in precedence.
