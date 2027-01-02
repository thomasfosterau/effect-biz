# Point of sale

A company's stores and their registers, the shifts worked on them and what was counted when each closed, and the gift cards and store credit that the company owes goods for.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import type * as Register from "@thomasfosterau/effect-biz/pos/Register";
import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";

const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));

// A shop that sells what a warehouse has, with one till.
export const openShop = (warehouseId: Location.WarehouseId, priceListId: PriceList.PriceListId) =>
  Effect.gen(function* () {
    const stores = yield* Stores.Stores;
    const registers = yield* Registers.Registers;
    const { id: storeId } = yield* stores.create({
      code: "SYD",
      name: "Sydney",
      warehouseId,
      priceListId,
    });
    return yield* registers.create({ storeId, code: "FRONT", name: "Front counter" });
  });

// A day on it: $100 to begin with, $4.50 spent on milk, and a count.
export const workShift = (registerId: Register.RegisterId) =>
  Effect.gen(function* () {
    const shifts = yield* Shifts.Shifts;
    const { id } = yield* shifts.open({ registerId, float: aud("100") });
    const { audit } = yield* shifts.moveCash(id, {
      kind: "paid-out",
      amount: aud("4.50"),
      reason: "Milk",
    });
    return yield* shifts.close(
      id,
      {
        count: [
          { denomination: Decimal.make("50"), pieces: 1 },
          { denomination: Decimal.make("0.50"), pieces: 91 },
        ],
      },
      audit.version,
    );
  });

console.log(Effect.isEffect(workShift)); // false
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1 ([its guide](../orm/pos.md)).
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Stores

A store sells the stock of one location of a warehouse, at the prices of one price list.

- **The location** is where the warehouse keeps its stock, unless you give another one that orders are picked from, such as a shop floor. A store that moves to another warehouse sells from where that one keeps stock, unless you say where.
- **The currency, and whether prices include tax,** are the price list's. A store's currency never changes: a list in another is refused (`pos.price-list-currency`).
- **A code** is capital letters and digits, unique in the company, and an archived store keeps its own.
- **Archive its registers first**: a store with any left is refused (`pos.store-in-use`).

## Registers

A register is one till with one cash drawer, in one store for good. `shiftId` is the shift that is open on it. Neither a new shift nor a restored register goes on what is archived, and a register with an open shift is not archived (`pos.shift-open`).

## Shifts

A shift begins with a float in the drawer and ends with a count of it. One is open on a register at a time: of two people who open one at once, the second is refused (`pos.shift-open`).

| Command      | What it records                                                                 |
| ------------ | ------------------------------------------------------------------------------- |
| `open`       | the float                                                                       |
| `moveCash`   | cash `paid-in`, `paid-out`, or `dropped` at the safe or the bank, with a reason |
| `openDrawer` | that the drawer was opened for no sale                                          |
| `close`      | the count, by denomination                                                      |

`movements` lists what `moveCash` and `openDrawer` recorded, with who did it and when.

Amounts are in the store's currency and in whole coins of it (cents, for dollars). Each command takes the version that was read, and refuses any other. Give it, so that a command sent twice takes effect once, and nothing happens between the count and the close.

### The closing report

A shift that is closed is its own report (a "Z report"), and nothing changes it or opens it again. While it is open, the same figures are the report so far (an "X report"). `number` counts a register's shifts from 1 with none left out.

- **`totals`** adds up what happened: sales and refunds by tender, the tax in each, cash paid in, paid out and dropped, and how often the drawer was opened for no sale. Sales and refunds are zero until the module takes them.
- **`closing.expected`** is what should be in the drawer: the float, cash sales and cash paid in, less cash refunds, cash paid out and drops. `Shift.expectedCash` works it out at any time.
- **`closing.variance`** is what was counted less that: below zero when some is missing. The float, what moved and the variance always come to the count exactly.

A count with a variance needs a `reason` (`pos.unexplained-variance`). The refusal does not say how much it is out by. To have tills counted blind, give whoever counts them `shift:close` but not `shift:read` or `shift:list`, and keep the answers to `move-cash` and the rest from them, which are the shift itself.

## Gift cards and store credit

See [their guide](stored-value.md).

## Permissions

`store:*` and `register:*` have `create`, `read`, `list`, `update`, `archive` and `restore`. `shift:*` has `open`, `read`, `list`, `move-cash`, `open-drawer` and `close`, so that opening the drawer for no sale can be a supervisor's alone. Opening and closing a shift takes no permission on the register.

## Events

`pos.store.*` and `pos.register.*` are `created`, `updated`, `archived` and `restored`. Opening a shift does not count as an update of its register. A shift's are `pos.shift.opened`, `cash-moved`, `drawer-opened` and `closed`, which has the whole report for the ledger. They carry ids and amounts, never a name or a reason. Give each `auditTrail` to the [audit trail](../core/audit-trail.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./pos/Store`, `./pos/Register`, `./pos/Shift`, `./pos/CashMovement`, `./pos/StoredValue`, `./pos/StoredValueEntry`, `./pos/ExpirySettings` | The entities, and what each command takes |
| `./pos/CardCode` | A gift card's code: how it is made, read and kept |
| `./pos/Stores`, `./pos/Registers`, `./pos/Shifts`, `./pos/StoredValues`, `./pos/StoredValueExpiry` | The services, their actions, and the `make` and `Implementation` of a provider |
| `./pos/StoreEvent`, `./pos/RegisterEvent`, `./pos/ShiftEvent`, `./pos/StoredValueEvent`, `./pos/ExpirySettingsEvent` | The domain events |
| `./pos/HttpApi` | All of it over JSON:API; needs `@thomasfosterau/effect-jsonapi` |
| `./pos/Rpc` | The same over `effect/rpc` |
