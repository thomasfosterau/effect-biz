# Units of measure

Everything the catalogue counts is a `Quantity` in a unit: `12 EA`, `2.5 KGM`. The codes are those of UN/ECE Recommendation 20, as on electronic invoices.

## The units there are (`./Unit`, `./Units`)

`Unit.standard` has the common ones, such as `EA` (each), `KGM` (kilogram), `LTR` (litre), `MTR` (metre) and `HUR` (hour). A tenant adds its own with `Units.create`, and `Units.all` gives both. A code belongs to one unit alone, so a standard one is never replaced.

A unit has a category (count, mass, length, area, volume or time) and a `factor`: how many of its category's reference unit one of it is. Units of one category convert, and no others do. A box or a pallet is of the category `package`, which says nothing of how many it holds: each product says that.

```ts
import { BigDecimal, Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";

const code = (text: string) => Quantity.UnitCode.make(text);

const program = Effect.gen(function* () {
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

const layer = Units.layer.pipe(
  Layer.provide([
    UnitRepository.layerMemory,
    ProductRepository.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    UnitOfWork.layerMemory,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // "73.152"
```

## Converting

- **It is exact.** A result with more decimal places than its unit counts to is refused (`catalogue.inexact-conversion`), unless you give a `rounding`.
- **A product's own conversions come first.** How many are in a box depends on what is in it, so a product has `packs`: `{ unit: "XBX", factor: 12 }`. Give `productId` to use them.
- **An archived unit still converts**, as records name it. A unit's code, category and factor never change, or they would change what those records say.
