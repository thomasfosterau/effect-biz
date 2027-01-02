# Point of sale, in your database

`@thomasfosterau/effect-biz-orm/pos/Pos` is a provider of [point of sale](../pos/README.md): it keeps stores, registers, shifts, gift cards and store credit in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Pos.layer` provides the services, over the tables that `Pos.module` makes. It reads warehouses, their locations, price lists and parties, so it goes over inventory and what is beneath it:

```ts
import { Layer } from "effect";
import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as Pos from "@thomasfosterau/effect-biz-orm/pos/Pos";

export const layer = Pos.layer.pipe(Layer.provideMerge(Inventory.layer));

console.log(Pos.module.name); // "pos"
```

[Inventory's guide](inventory.md) has the whole layer beneath it. Run `Pos.module` with the host's other migrations, before anything uses the services ([Migrations](../sql/migrations.md)).

It reads the other modules through their services, [as a system principal](reading-others.md): allow `pos.look-up` `warehouse:read`, `stock-location:read`, `price-list:read` and `party:read`, which `Pos.lookUp` lists.

Give [`PosSubscriber.repointMerged`](party.md) to the host's `Dispatcher`, so that the store credit of parties that were merged goes to the one that replaced them.

## How it is kept

- **One row for each** store, register, shift and cash movement, in `effect_biz_pos_stores`, `_registers`, `_shifts` and `_cash_movements`. A shift's totals are on its row, and a movement's is written with them.
- **A register's row says which shift is open**, and opening or closing one changes it. Of two people who open one at once, the second finds the row changed, starts again and is refused.
- **A register that is added or restored changes its store's version**, so that the store can't be archived meanwhile.
- **Each gift card and store credit is one row** in `_stored_values`, with its balance and its holds, and every command writes it at the version that was read. Of two tills that spend at once, the second starts again on what the first left. What changed the balance is in `_stored_value_entries`, written with it.
- **A gift card's code is not kept.** Its SHA-256 digest is in `_card_codes`, a table that only looking a code up reads.
- **Codes** are unique in a company for stores and in a store for registers, and archived ones keep theirs.
- **Ids** are UUIDs. Any other is `NotFound`.
