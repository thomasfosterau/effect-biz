# Units of measure

Everything the catalogue counts is a `Quantity` in a unit: `12 EA`, `2.5 KGM`. The codes are those of UN/ECE Recommendation 20, as on electronic invoices.

## The units there are (`./Unit`, `./Units`)

`Unit.standard` has the common ones, such as `EA` (each), `KGM` (kilogram), `LTR` (litre), `MTR` (metre) and `HUR` (hour). A tenant adds its own with `Units.create`, and `Units.all` gives both. A code belongs to one unit alone, so a standard one is never replaced.

A unit has a category (count, mass, length, area, volume or time) and a `factor`: how many of its category's reference unit one of it is. Units of one category convert, and no others do. A box or a pallet is of the category `package`, which says nothing of how many it holds: each product says that.

```ts
import { BigDecimal, Effect } from "effect";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";

const code = (text: string) => Quantity.UnitCode.make(text);

export const program = Effect.gen(function* () {
  const units = yield* Units.Units;
  yield* units.create({
    code: code("BOLT"),
    name: "Bolt of cloth",
    category: "length",
    factor: Decimal.make("36.576"), // metres, the reference unit of length
    decimals: 2,
  });
  const bolts = new Quantity.Quantity({ amount: Decimal.make("2"), unit: code("BOLT") });
  return BigDecimal.format((yield* units.convert(bolts, code("MTR"))).amount);
});

console.log(Effect.isEffect(program)); // true
```

Run, it gives `73.152`: two bolts, in metres.

## Converting

- **It is exact.** A result with more decimal places than its unit counts to is refused (`catalogue.inexact-conversion`), unless you give a `rounding`.
- **A product's own conversions come first.** How many are in a box depends on what is in it, so a product has `packs`: `{ unit: "XBX", factor: 12 }`. Give `productId` to use them.
- **An archived unit still converts**, as records name it. A unit's code, category and factor never change, or they would change what those records say.
