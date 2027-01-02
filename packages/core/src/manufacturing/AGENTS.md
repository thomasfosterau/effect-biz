# `@thomasfosterau/effect-biz/manufacturing`

Manufacturing: bills of materials, which say what a product is made from, in revisions. Guide: [`docs/manufacturing/`](../../../../docs/manufacturing/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/manufacturing/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs) and `catalogue`: what is made and used are its variants, in its units. `catalogue` never imports it.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **What an active bill is made of never changes.** Only the days it is in effect do. A change is another revision.
- **Which bill is in effect is `BillOfMaterials.inEffect`'s to say**, from the days alone. Bills may overlap; nothing closes the one before.
- **A revision is never used twice** for a company's variant, and counts those archived.
- **No bill is activated that makes a variant part of itself**, alternates and optional components included. Two halves of a cycle activated at once can slip through, so whatever walks down the bills must stop at one.
- **Scrap is on top of the quantity**, so that it multiplies exactly. Never divide by what is left.
- **The explosion and the roll-up are worked out here** (`internal/explosion.ts`, `internal/costing.ts`), from the bills that a provider read. Both refuse a cycle.
- **Quantities stay exact ratios until a line is counted**, in its product's own unit: up for what is used, down for what is left over, never for a phantom.
- **A roll-up never rounds a quantity up**, as it costs one of many. Something without a cost is refused, never taken for nothing.
- **An event carries ids and days**, never a note or other text that somebody wrote.
- **A method added to `BillsOfMaterials` goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Bill of materials** — what a company makes some of a variant from. Each is one **revision** of the recipe.
- **Component** — something used in the making. An **alternate** may be used in its place.
- **Scrap** — what is used up beyond what ends up in the product, as a percentage of that.
- **Phantom** — a variant that is made only on the way to another, and never put into stock.
- **Explosion** — what making some of a variant takes, down through the bills of its components.
- **Roll-up** — what making a variant costs, from the bottom up.
- **By-product** — what else comes of the making. A **co-product** is one that bears part of the cost.
