---
"@thomasfosterau/effect-biz": minor
---

Add printed documents (part of #137). `./Document` is the data that a template lays out: who it is from and for, its labels, and each amount, day and quantity as an exact value and as the locale writes it. The host answers `Document.Branding` with a company's address, logo and footer, and a locale package translates the labels with `documentLabels`, so `Localisation.layer` now provides `Document.Labels` too. `purchasing/PurchaseOrderDocuments` gives what a purchase order prints for its supplier, over HTTP and RPC as well.
