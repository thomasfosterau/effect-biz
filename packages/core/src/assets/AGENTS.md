# `@thomasfosterau/effect-biz/assets`

The assets a company keeps: what each is, where it is, who has it and what state it is in. Guide: [`docs/assets/`](../../../../docs/assets/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/assets/` is the provider that stores it, and nothing here may need it.

Imports core's foundation (`packages/core/src/*.ts`), effect-auth, an optional peer of core that this module needs, and only the ids of hr (employees, departments) and inventory (warehouses, locations, receipt lines, postings), with the goods that inventory's `Withdrawal` describes. It posts nothing to the ledger: its events carry what depreciation needs.

## Invariants

- **`make` validates and authorises**, and a provider does neither.
- **Where an asset is changes only by `transfer`**, which adds a placement. None is changed or removed, so its history answers for any past day.
- **Days go forward**: no transfer is before the last one, no disposal before the last transfer or the day the asset was acquired, and nothing is on a day to come.
- **An asset is never part of itself**, at any depth, nor of another company's, or one that is archived or disposed of.
- **What is part of an asset moves and goes with it.** A disposal's proceeds are on the asset that was disposed of, never on its parts, so that they add up.
- **A disposed asset changes no more**, and is not archived: only what was entered by mistake is. It may still get files.
- **An asset's cost is its own**, without its parts', in the company's base currency and exact.
- **Costs add up.** Splitting, merging and disposing leave what all assets cost as it was: a split takes the new asset's cost from the old one's, and a merged asset keeps none. An asset whose cost came from stock or a split is not archived, nor its cost edited.
- **An asset made of stock cost what inventory is worth less**, to the cent, in one unit of work. A line of a receipt makes one asset.
- **A merged asset changes no more**, as a disposed one.
- **`Acquisitions` is a service and group of its own**, as it needs inventory to keep stock, and a host may have none.
- **`set-status`, `transfer`, `dispose`, `split`, `merge` and `capitalise` are permissions of their own**, apart from `update`.
- **Both surfaces call `internal/api.ts`**, and a service's new method goes on each, under one name (`assets.asset.transfer`). `tests/assets/Api.test.ts` checks that they ask the same of a provider.
- **An event carries ids, days, amounts and the category**, never an address, a description or who has the asset.

## Terms

- **Asset**: a thing that a company owns and keeps track of.
- **Part**: an asset that another is made of, by its `parentId`.
- **Placement**: where an asset was, who had it and for which department, from a day on.
- **Custodian**: the employee who has an asset.
- **Disposal**: how and when an asset left the company: by sale, as scrap, or written off.
- **Merger**: which asset one became part of the cost of, and when.
- **Capitalise**: to make an asset of something in stock. Depreciation goes by its **category**.
