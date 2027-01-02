# Dimensions, in your database

`@thomasfosterau/effect-biz-orm/dimensions/Dimensions` is a provider of [dimensions](../dimensions/README.md): it keeps `Dimensions`, `DimensionValues`, `DimensionSettings` and `DimensionDefaults` in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`StoredDimensions.layer` provides all four, over the tables that `StoredDimensions.module` makes. `reorganise` is the module's own example, which knows nothing of either. Add `LineDimensions.layer` over them to work out a document's dimensions:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as StoredDimensions from "@thomasfosterau/effect-biz-orm/dimensions/Dimensions";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";

const reorganise = Effect.gen(function* () {
  const dimensions = yield* Dimensions.Dimensions;
  const values = yield* DimensionValues.DimensionValues;
  const { id: dimensionId } = yield* dimensions.create({
    code: "cost-centre",
    name: "Cost centre",
  });
  const shops = yield* values.create({ dimensionId, code: "SHOPS", name: "Shops" });
  const perth = yield* values.create({
    dimensionId,
    code: "PER",
    name: "Perth",
    parentId: shops.id,
  });
  const west = yield* values.create({ dimensionId, code: "WEST", name: "Western Australia" });

  // From July, Perth is part of the west.
  yield* values.update(perth.id, {
    validTo: Option.some(CalendarDate.CalendarDate.make("2026-06-30")),
    replacedById: Option.some(west.id),
  });
  const { items } = yield* values.find({ eq: { dimensionId } });
  return items.map(({ code }) => code);
});

const layer = StoredDimensions.layer.pipe(
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

Effect.runPromise(
  Migrator.run([Foundation.module, StoredDimensions.module]).pipe(
    Effect.andThen(reorganise),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then((codes) => console.log(codes.join(", "))); // SHOPS, PER, WEST
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

Two commands at once on the values of one dimension take turns, so that together they can't make a value part of itself.

## Settling documents

`@thomasfosterau/effect-biz-orm/dimensions/DocumentLink` has documents take what [the company's rules](../dimensions/README.md#in-the-modules-documents) give them. Provide its `layer` beneath the modules that keep documents, over `LineDimensions.layer`, and allow its `lookUp` in your policies ([Modules that read each other](reading-others.md)). Without the policies, no order is confirmed: it fails with `Unavailable`.
