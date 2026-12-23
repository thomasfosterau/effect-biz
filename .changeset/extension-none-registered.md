---
"@thomasfosterau/effect-biz": patch
---

`ExtensionRegistry.validate` refuses every namespace of a kind of entity that has no extension registered, as `Extension.layerEmpty` documents. It accepted them all, unchecked.
