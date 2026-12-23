---
"@thomasfosterau/effect-biz": minor
---

`JsonApi.updatePayload(resource)` is an update endpoint's payload with the version the entity was read at, in the resource object's `meta`. `Api.Caller` may name the `principal` a request is authorised as, handlers can read the whole caller from the new `Api.CurrentCaller`, and `Authorization.withCallerPrincipal` provides that principal as effect-auth's `CurrentPrincipal`.
