---
"@thomasfosterau/effect-biz": minor
---

Add gift cards and store credit to `./pos`. `pos/StoredValues` issues a gift card, whose code it says once, gives a customer store credit, holds an amount for a sale and then spends or releases it, pays a balance out, and blocks a lost card. A balance is the sum of its entries and never below zero, however many tills spend it at once. `pos/StoredValueExpiry` says how long a company's last: for ever, unless it is set. Both are in `pos/HttpApi` and `pos/Rpc`.
