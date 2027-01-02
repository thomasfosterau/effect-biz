# Payments modules

What `@thomasfosterau/effect-biz/Payments` exports, which the package root also exports as `Payments`.

Every module is a namespace (`Payments.Customer`, `Payments.Money`), except `Page` and `PaymentsError`: their exports are flat (`Payments.Page`, `Payments.PaymentNetworkError`). No module has a subpath of its own.

| Module | Purpose |
| --- | --- |
| `Customer`, `Product`, `Price`, `PaymentIntent`, `Subscription`, `Refund` | The capability, its entity, its params (`CreateParams`, `UpdateParams`, `ListParams`, …), its enums, the accessor functions, and `stream`, which lists every page. |
| `CheckoutSession`, `BillingPortal` | Hosted checkout and billing portal sessions: an entity whose `url` you redirect to. |
| `Money` | `Money` (minor-unit amount + currency), `make`, the branded `Currency`, `fromMoney` / `toMoney` (to and from the exact `./Money`) with `MinorUnits`, and `Metadata`. |
| `Page` | `Page<A>` and `Deleted`. |
| `PaymentsError` | The error classes and the `PaymentsError` union. |
| `IdempotencyKey` | The branded key, `generate` and `validate`. |
| `Enumeration` | The lenient-enum helpers: `Other`, `other`, `isOther`, `lenient`, `parse` (a raw string → a known literal or `Other`) and `fromWire` (the same as a `Schema` codec, for a provider's wire schema). |
| `Stub` | Capability layers that fail every call with one error: `layer`, one constructor per capability, `unavailable`, and the `Failure` / `Capabilities` types. |
