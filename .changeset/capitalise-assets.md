---
"@thomasfosterau/effect-biz": minor
---

Make assets of stock: `assets/Acquisitions` takes the goods of a receipt's line, or some of what is in a location, out of inventory as one asset that cost what they were worth. `Assets.split` and `Assets.merge` divide and join assets so that their costs still add up. Inventory has the service `Withdrawals`, the action `stock:withdraw`, and the optional ledger purpose `inventory.capitalised`, which such goods are posted to instead of cost of goods sold.
