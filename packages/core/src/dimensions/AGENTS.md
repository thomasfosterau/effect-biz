# `@thomasfosterau/effect-biz/dimensions`

What a tenant tells its figures apart by, beside their account: its dimensions, such as cost centres, departments and projects, and the values of each. Guide: [`docs/dimensions/`](../../../../docs/dimensions/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `./LineDimensions` is the exception: `layer` works over the others, whoever provides them, and needs no provider of its own. `packages/orm/src/dimensions/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`) and effect-auth, an optional peer of core that this module needs. `DimensionSet`, what a line carries, is in the foundation, so that a document or the ledger can have one without this module.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **An event carries ids and codes**, never a name.
- **A code never changes**, nor does the dimension of a value. Lines name a dimension by its code, and a value by its id.
- **Nothing here changes what was written.** A value that ends keeps its lines; `DimensionValue.currentOf` says what it is now.
- **A value is never part of itself, and never takes its own place**, through any other. A provider has to keep that true of two changes at once.
- **A parent and a replacement are of the same dimension.**
- **Resolving is pure** (`./Resolution`), and refuses nothing: it says what is wrong, and `accept` refuses it. Whatever posts a document has to call `accept`. The modules' documents do so through the foundation's `DocumentDimensions`, which `effect-biz-orm/dimensions/DocumentLink` fills, so that none imports this module.
- **What a line or its document says is never changed**, not for a replacement nor when it is of no use: it is a problem. Only a default is passed over, or followed to what replaced it.
- **A record is named by an `EntityRef`**, so that a default needs no change to the module that keeps the record, and no import of it.
- **A command added to a service goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Dimension** — something that figures are told apart by. All of a tenant's companies share it.
- **Value** — one of what a dimension has: one cost centre.
- **Level** — whether each line of a document has a value of its own (`line`) or all have the same (`document`).
- **Dimension set** — a value for each of some dimensions, on a line.
- **Source** — what a record is to a line, which may have defaults: its `product`, `party`, `employee` or `warehouse`.
- **Precedence** — the order in which the defaults of sources are tried, by company.
- **Combination** — values that a line needs when it has some other value.
- **Replacement** — the value that takes another's place after its last day.
