# `@thomasfosterau/effect-biz/manufacturing`

Manufacturing: bills of materials, which say what a product is made from, and routings, which say what work that takes and at which work centres, both in revisions; work orders, which have some of it made; and planning, which says what to make and buy. Guide: [`docs/manufacturing/`](../../../../docs/manufacturing/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/manufacturing/` is the provider that stores it, and nothing here may need it.

Imports core's foundation, effect-auth (an optional peer of core that this module needs), `catalogue`: what is made and used are its variants, in its units; and `inventory`, for work orders, where they are made, and what they reserve, bring and cost, and for planning, what there is, is promised and is to come. `LedgerLink.ts` alone also imports `ledger`, and stays out of the barrel. `PlanningWorkflow.ts` alone also imports `workflow`, for the workflow that plans on a schedule. None of them imports it.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **Bills and routings go through one life, and `internal/revisions.ts` decides it for both.** What an active one says never changes: only the days it is in effect do, and a change is another revision.
- **Which one is in effect is `inEffect`'s to say**, from the days alone. They may overlap; nothing closes the one before.
- **A revision is never used twice** for a company's variant, and counts those archived. Bills and routings are numbered apart.
- **A bill and a routing know each other by an operation's code alone** (a component's `operation`), and neither command checks it against the other.
- **Times are exact decimals of minutes, for the routing's whole quantity**: a third of a minute each is one minute for three.
- **A work centre keeps no history.** Its hours and rates count from when they change, for every day.
- **No bill is activated that makes a variant part of itself**, alternates and optional components included. Two halves of a cycle activated at once can slip through, so whatever walks down the bills must stop at one.
- **Scrap is on top of the quantity**, so that it multiplies exactly. Never divide by what is left.
- **The explosion and the roll-up are worked out here** (`internal/explosion.ts`, `internal/costing.ts`), from the bills that a provider read. Both refuse a cycle.
- **Lead times and loads are worked out here too** (`internal/scheduling.ts`), from the routings and work centres that a provider read, and the days that `HolidayCalendars` says are worked. What is left of a day is an exact fraction (`internal/fraction.ts`), rounded only in the answer.
- **The load is never levelled.** Each job is where its own lead time puts it, and too much on a day is for the caller to see.
- **Quantities stay exact ratios until a line is counted**, in its product's own unit: up for what is used, down for what is left over, never for a phantom.
- **A roll-up never rounds a quantity up**, as it costs one of many. Something without a cost is refused, never taken for nothing. Work without a routing is nothing, and the answer says that it has none.
- **A work order keeps what it was released with** (`plan`), and nothing reads its bill or routing again after that.
- **What an order asks of inventory is worked out here** (`internal/ordering.ts`): its demand by the ids of its components, and its supply by its own id, or a by-product's.
- **What is done for an order is added to its `progress`** (`internal/doing.ts`), in one unit of work with the moves, which name the order as their source and the line of the plan. Each command posts once.
- **What something was to cost is not on the order**, which more people read than may see costs: inventory keeps it with what is expected.
- **What an order cost is records beside it** (`WorkOrderCost`, `internal/spending.ts`), which are added and never changed. Neither the order nor an event says an amount.
- **What its stock cost is inventory's to say**, by the valuation entries of its moves, and is never copied. A later true-up of them is not the order's.
- **What was made keeps its worth.** Closing an order expenses what it cost beyond that, so that nothing of it is left in work in progress.
- **A cost that nobody knows is named** (`uncosted`), never taken for nothing.
- **Inventory is asked as a system principal**, `WorkOrders.NAME` or `Planning.NAME`, never as the caller.
- **A plan is worked out here, and only here** (`internal/planning.ts`, over `internal/netting.ts`), from a snapshot that a provider read. The same snapshot always gives the same plan. It changes no document, and a run never changes: what applies one is apart.
- **A planned work order is planned around as it is**: inventory hears of one only once it is released, so the plan adds what it takes and brings. Count neither twice.
- **A work order that planning made and nobody has changed or released is planning's own** (`isFirm` in `internal/applying.ts`, by who changed it last): a run leaves it out of what there is, and applying the next plan changes or cancels it. Nothing else may change one as `Planning.NAME`. Every other order stays as it is.
- **Applying a plan only makes the orders what the plan says** (`reconcile`), so that it can be cut short and begun again. Only the latest run is applied.
- **A forecast is what is sold in all, orders included** (`internal/demand.ts`): each order is taken off one forecast, also once it has left, and only the rest is needed besides the orders.
- **What can't be planned is a line with a reason**, and stops nothing else, but for a cycle.
- **An event carries ids, codes and days**, never a note or other text that somebody wrote, nor what an hour costs.
- **A method added to a service goes to `./HttpApi` and `./Rpc` too**, which stay out of the barrel.

## Terms

- **Planning run** — one plan of a warehouse, with a **line** for each thing to do. It is **netted**: what there is and is to come is taken off what is needed.
- **Forecast** — how much of a variant a warehouse is thought to sell in a period.
- **Lot size** — how much of a variant is made or bought at once. Without one it is **lot for lot**: what is short.
- **Work order** — some of a variant to make in a warehouse, by a day.
- **Bill of materials** — what a company makes some of a variant from. Each is one **revision** of the recipe.
- **Component** — something used in the making. An **alternate** may be used in its place.
- **Scrap** — what is used up beyond what ends up in the product, as a percentage of that.
- **Phantom** — a variant that is made only on the way to another, and never put into stock.
- **Work centre** — where work is done: a machine, a bench or a team. Each of its **stations** does one job at a time.
- **Routing** — the work that making some of a variant takes, one **operation** after another.
- **Setup** — getting ready for an operation, once however much is made. Its **run** is the work itself.
- **Queue** and **move** — waiting at the work centre before an operation, and going on to the next after it.
- **Explosion** — what making some of a variant takes, down through the bills of its components.
- **Lead time** — how long making some of a variant takes, from the first queue to the last move.
- **Work in progress** — what orders cost beyond what they made so far, until they are closed.
- **Load** — how long jobs take at a work centre, against its **capacity**: how long all of its stations work.
- **Roll-up** — what making a variant costs, from the bottom up.
- **By-product** — what else comes of the making. A **co-product** is one that bears part of the cost.
