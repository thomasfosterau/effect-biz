---
"@thomasfosterau/effect-biz": minor
---

Customers and suppliers can be brought in from files. `./party/PartyImporter` now reads roles, tags, an identifier, a website and an address too, and `./party/PartyAddressImporter`, `./party/ContactImporter` and `./party/ProfileImporter` bring in more addresses, the people to ask for, the terms of trade and the credit holds. A row that looks like a party which is here already is a problem that names the matches, until `ImportJobs.choose` says whether to join it to one, add it or skip it. An importer of your own looks for them with `match`, and `Importer.YesOrNo` and `Importer.several` read cells that say yes or no, or hold a list.

The catalogue can be as well: units, categories, attributes, products, their variants, what suppliers sell them for, and price lists, with `./catalogue/UnitImporter`, `./catalogue/CategoryImporter`, `./catalogue/AttributeImporter`, `./catalogue/ProductImporter`, `./catalogue/SupplierProductImporter` and `./catalogue/PriceListImporter`. `Products.create` takes `isActive`, for a product that is no draft.
