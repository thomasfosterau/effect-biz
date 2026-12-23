---
"@thomasfosterau/effect-biz": minor
---

Add the HTTP and RPC conventions every module shares (#35). `@thomasfosterau/effect-biz/Api` has what both surfaces use: `RequestContext`, which a host implements to say which tenant, company and actor a request acts for; `RpcContext` / `layerRpc`, the RPC middleware that provides them; `Errors`, the shared error channel as an RPC's `error`; and `listRequest` / `page` for lists. `@thomasfosterau/effect-biz/JsonApi` is the JSON:API v1.1 side and the one subpath that imports `@thomasfosterau/effect-jsonapi`, a new optional peer (`^0.33.0`): each `BizError` as an error document with its `httpStatus`, the `HttpContext` middleware, idempotency keys scoped to the caller (`layerIdempotency`), and `toListRequest` / `pageLinks` for list parameters. A denial's `trace` is never sent on either surface. `./Testing` gains `httpClient`, an in-process typed client of an HTTP API.
