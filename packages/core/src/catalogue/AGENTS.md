# `@thomasfosterau/effect-biz/catalogue`

The catalogue: units of measure, products and their variants, kits, suppliers' terms, price lists and pricing. Guide: [`docs/catalogue/`](../../../../docs/catalogue/).

## Boundary

Imports only core, the party module, the imports module's `Importer` (in this module's importers alone), effect-jsonapi (an optional peer, from `./HttpApi` and `./Client` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). It keeps nothing: a provider does, over each service's `make` (`packages/orm/src/catalogue` is one), and shares the rules in `./ProviderInternal`. Never inventory, sales or purchasing: what the catalogue needs of them is a port the host fills (`InventoryUsage`, `ProductCosts`, `ConfiguredPrices`, core's `ExchangeRates`).

## Invariants

- **An event carries ids and codes**, never a name, a price or a cost.
- **A conversion is exact or refused.** It rounds only with the mode the caller names.
- **A unit's code, category and factor never change**, as stored quantities depend on them. A tenant's unit never takes a standard one's code.
- **A variant is retired, never removed**, and keeps its id: orders, stock and price lists name it.
- **A SKU and a barcode are one product's alone**, for commands that run at once too.
- **A kit's explosion and a category's path end**, whatever is stored: a cycle can still come of two changes made at once.
- **Pricing is pure** (`internal/pricing.ts`): a provider reads everything first, and the engine decides. A change to which price wins changes the table in `packages/orm/tests/catalogue/pricingSuite.ts` and the guide.
- **Every price has its `steps`.** A new way to come to a price adds a step for it.
- **An order's discount is allocated so that the lines add up to it**, with nothing lost to rounding.
- **No quote mixes currencies, or prices with tax and without.**
- **An importer changes what its file says and nothing else**: a product's variants, an attribute's values and a supplier's larger quantities that it leaves out stay.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the root. What a supplier charges is in a group of its own. The groups are in `internal/httpGroups.ts` and `internal/rpcGroups.ts`, apart from their handlers.
- **`./Client` is for browsers**: nothing that it imports may need a service, storage or effect-auth. `vp run check` bundles it and fails on server code.

## Terms

- **Unit** — a unit of measure, by its UN/ECE code.
- **Base unit** — the one a product's stock is counted in.
- **Pack** — a unit a product comes in, and how many of the base unit it holds.
- **Product** — something sold, bought, made or done.
- **Variant** — one way a product comes: what is ordered, stocked and priced.
- **Attribute** — what variants differ in: size, colour. An **axis** is one a product uses, with its values.
- **Kit** — a product sold as one line and picked as its **components**.
- **Supplier's terms** — how one supplier sells a variant, and for how much (`SupplierProduct`).
- **Offer** — what a supplier would sell to meet a request.
- **Price list** — a company's prices in one currency, for an **audience**, for some days.
- **Base list** — the list another takes its prices from, adjusted.
- **Break** — the quantity a price starts at.
- **Discount rule** — what comes off a line or an order.
- **Quote** — what some lines cost a buyer on a day, and why. Not stored.
