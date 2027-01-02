---
"@thomasfosterau/effect-biz": minor
---

Add invoices, in the new module `./invoicing`: a company drafts one, issues it with the next number, its tax, its due days and its amounts in the company's own currency, and voids it. `./tax/Conversion` is what a document and its tax come to in another currency, adding up to the cent.
