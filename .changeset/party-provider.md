---
"@thomasfosterau/effect-biz": minor
---

The services in `./party` are abstract, and a provider supplies them: `PartyDirectory` of `@thomasfosterau/effect-biz-orm` keeps parties in Postgres, SQLite or Cloudflare D1. `Parties.layer`, `Profiles.layer`, `./party/PartyRepository`, `./party/ProfileRepository` and `./party/Sql` are gone. `PartyQuery` and `phoneKey` are in `./party/Party`. `PartyAccess.resolver` takes how to find the party of an account, and `PartyDirectory.resolver` is the one over a database. Creating a party is authorised on `Party::"*"`, and reading one by a merged party's id also on the survivor. The CRM's `Timeline.make` takes how to find the parties merged into another.
