# @thomasfosterau/effect-biz-catalogue

The catalogue: units of measure, products and their variants, kits, suppliers' terms, price lists and pricing. Guide: [`docs/catalogue/`](../../docs/catalogue/).

## Boundary

Imports only core, the party package, the SQL package (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (a required peer: the services authorise their own commands). Never inventory, sales or purchasing: what the catalogue needs of them is a port the host fills (`InventoryUsage`, `ProductCosts`, core's `ExchangeRates`).

## Invariants

- **Private until the owner publishes it** (`"private": true`, no changesets). Never remove `private` in a feature PR ([PUBLISHING.md → A new package](../../docs/PUBLISHING.md#a-new-package)).
- **An event carries ids and codes**, never a name, a price or a cost.
- **A conversion is exact or refused.** It rounds only with the mode the caller names.
- **A unit's code, category and factor never change**, as stored quantities depend on them. A tenant's unit never takes a standard one's code.
- **A variant is retired, never removed**, and keeps its id: orders, stock and price lists name it.
- **A SKU and a barcode are one product's alone.** The service checks for a precise error; `./Sql`'s unique index holds it for commands that run at once. A field that is to be unique joins `lookupsOf` and that index.
- **`matches` in `src/internal/products.ts` defines `Products.find`.** `./Sql` must agree: a condition is added to `conditionsOf`, which both read, and to the cases of `tests/productsSuite.ts`.
- **A product's lookups are written with its row**, in one transaction (`product_lookups`).
- **A kit's explosion and a category's path end**, whatever is stored: a cycle can still come of two changes made at once.
- **Pricing is pure** (`src/internal/pricing.ts`): `Pricing.quote` reads everything first, in a number of statements that does not grow with the lines (`tests/Sql.test.ts` counts them), and the engine decides. A change to which price wins changes the table in `tests/pricingSuite.ts` and the guide.
- **Every price has its `steps`.** A new way to come to a price adds a step for it.
- **An order's discount is allocated so that the lines add up to it**, with nothing lost to rounding.
- **No quote mixes currencies, or prices with tax and without.**
- **A price list, a rule and a supplier's terms name no merged party** once the subscribers have run. A new party field joins them.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released. Their columns are in `src/internal/tables.ts`.
- **A command added to a service is added to both `./HttpApi` and `./Rpc`**, which stay out of the root. What a supplier charges is in a group of its own.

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
