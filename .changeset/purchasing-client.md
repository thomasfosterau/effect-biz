---
"@thomasfosterau/effect-biz": minor
---

`purchasing/Client` has typed clients of purchasing for browsers: `makeHttp` over JSON:API and `makeRpc` over RPC, with the groups they are made from. A bundle of it holds none of the services. `DocumentNumber` has the schemas of a document's number and type apart from `NumberSequence`, which still exports them.
