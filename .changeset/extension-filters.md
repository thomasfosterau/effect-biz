---
"@thomasfosterau/effect-biz": minor
---

Find entities by a host's extension fields. An extension whose schema is a struct has `where`, which makes a typed condition (`Loyalty.where({ tier: "gold" })`, or a list of values) for a query's new `extensions`. `Query.run` and `effect-biz-sql`'s repositories agree on it, and `Extension.matches` is the rule they follow. `ExtensionRegistry` gains `checkConditions`, which refuses a condition on an extension that is not registered for the entity.
