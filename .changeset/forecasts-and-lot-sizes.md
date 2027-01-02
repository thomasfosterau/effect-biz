---
"@thomasfosterau/effect-biz": minor
---

Plan for what is thought to be sold, and in lots. `manufacturing/Forecasts` keeps how much of a variant a warehouse sells in a period, which planning takes what customers ordered off. `manufacturing/LotSizes` keeps how much is made or bought at once: a fixed quantity, or a minimum and a multiple. `Reservations.find` takes `wantedSince`.
