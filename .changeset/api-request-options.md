---
"@thomasfosterau/effect-biz": patch
---

`Api.requestOptions` makes a module's RPC and HTTP groups refuse a name their request schemas don't have. `Api.listRequest` said that it did so itself, but ignored a misspelt condition.
