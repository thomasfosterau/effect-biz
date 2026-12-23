---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-payments-stripe": minor
---

Build the core on `@thomasfosterau/effect-domain`, with queries on `@thomasfosterau/effect-ext`'s `Query`. Both are now dependencies, and the `effect` peer range is `^4.2.0`, effect-domain's floor, in the core and the Stripe provider.

- `./Entity` is new: `Entity.make(name, schema)` is an entity's effect-domain type and aggregate, and `Entity.repository` the writes of a `Repository.Port` over any store, plus `execute`, which runs a domain package's own commands and records the events they decide.
- `Memory.repository(store, entity, options)` takes an `Entity` in place of the `entity` name and `withAudit`; `Company.entity` is exported.
- **Updating an archived entity now fails with `InvalidTransition`** (`Repository.Port`'s `update` and `Company.update` declare it): restore it first. Before, the update applied and the entity stayed archived.
- `UnitOfWork` is effect-domain's `Transaction` service: `UnitOfWork.transaction(effect)` is unchanged, `UnitOfWork.within(unitOfWork, effect)` replaces the service's own `transaction` method, and `UnitOfWork.once` commits without retrying. A nested transaction that fails now drops only its own staged writes when the outer command recovers.
- `Query.lower`, `Query.references`, `Query.positionOf` and `Query.pageOf` are what a storage layer needs to run a query; `Query.matches` and `Query.order` are removed.
- An event definition's `happened(payload)` makes the event a decision carries, and `EventRecorder.domainOutbox` is effect-domain's `Outbox` over the recorder.
