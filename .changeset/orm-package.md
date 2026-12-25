---
"@thomasfosterau/effect-biz": minor
---

`sql/SqlRepository`'s `make` also takes an `alongside` that returns an effect, for statements that must be built in one, such as those of effect-orm.
