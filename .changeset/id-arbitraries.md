---
"@thomasfosterau/effect-biz": patch
---

`Id.make`'s schemas can be sampled: `Arbitrary.schema` generates lower-case UUIDv7 strings for them, and so for every entity that has one.
