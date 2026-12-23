---
"@thomasfosterau/effect-biz": minor
---

Add extension fields and personal data annotations. `./Extension`'s `make` defines a host application's own typed field on a kind of entity, under a namespace; its `of` and `get` write and read it. The `ExtensionRegistry` service (`layer`, `layerEmpty`) validates an entity's extensions, refuses a namespace nobody registered, and says which may enter a domain event (`publishable`). `./PersonalData` marks a schema as personal data of a class (`annotate`) and finds marked schemas (`classOf`, `isPersonal`).
