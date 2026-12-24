---
"@thomasfosterau/effect-biz": minor
---

The domain modules and the SQL foundation are part of this package, each behind its own import path: `./sql`, `./party`, `./crm`, `./service`, `./catalogue` and `./workflow`, whole or a file at a time (`@thomasfosterau/effect-biz/party/Parties`). None is loaded by the root entry. They need the optional peer `@thomasfosterau/effect-auth`, and their HTTP surfaces `@thomasfosterau/effect-jsonapi`.
