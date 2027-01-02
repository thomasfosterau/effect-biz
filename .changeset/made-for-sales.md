---
"@thomasfosterau/effect-biz": minor
---

Set what a work order makes for a sales order aside for it first. A work order whose `origin` is a line of a sales order puts its output into stock for that line, ahead of others who wait for the same thing. Lines of `Stock.post` take `bringsFor`, which names the document that stock is brought for.
