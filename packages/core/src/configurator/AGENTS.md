# `@thomasfosterau/effect-biz/configurator`

Products that are made to order: what can be chosen about one, the rules between choices, and the price, the bill of materials and the routing that they come to. Guide: [`docs/configurator/`](../../../../docs/configurator/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/configurator/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs), `catalogue`, whose variants configurations are, and `manufacturing`, whose bills and routings they are made by. Neither imports it: pricing asks through the catalogue's `ConfiguredPrices` port.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **What choices come to is worked out here** (`internal/engine.ts`), from the model and the choices alone. A provider only looks up and saves.
- **Formulas, conditions and rules are data**, never code, and every step is exact: there is no division but `Count`, which gives whole numbers.
- **Every problem is given at once**, each with its group, its option and its reason.
- **The same choices are the same configuration.** `keyOf` is what they are told apart by, and its hash is stored: a change to it gives every configuration a second variant. A group with nothing chosen is not in it.
- **A configuration never changes what was chosen.** Only its bill, its routing and the hash of their recipe do.
- **A configuration's price is the model's as it is now**, and is refused when the model no longer allows it.
- **The other modules are asked as a system principal** of the provider's, never as the caller. Whoever asks for a price needs `pricing:quote` of their own.
- **Work is planned by a subscriber** of the provider's, which sales and manufacturing know nothing of. It plans one work order in each transaction, and never changes one.
- **An event carries ids**, never a name or other text that somebody wrote.
- **A command added to a service goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Configurable product** — how one company configures one product: its **model**.
- **Group** — something to choose: one or several **options**, or a number.
- **Effect** — what a choice adds to the price, the components or the work.
- **Rule** — what may be chosen together, with the reason a person is given.
- **Configuration** — what was chosen, and the variant that is sold, stocked and made as that.
- **Recipe** — the components, work and prices that some choices come to.
