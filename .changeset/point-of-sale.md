---
"@thomasfosterau/effect-biz": minor
---

Add `./pos`, point of sale. `pos/Stores` and `pos/Registers` keep where a company sells at the counter: each store has a warehouse, a location in it and a price list. `pos/Shifts` opens a till with a float, records cash paid in, paid out and dropped, and closes it with a count by denomination, which gives the variance and the closing report. All of it is over JSON:API (`pos/HttpApi`) and RPC (`pos/Rpc`).
