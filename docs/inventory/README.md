# Inventory

Inventory: warehouses and their locations, the stock ledger, reservations, lots and serial numbers, and what stock is worth.

## Example

```ts
import { Effect, Layer } from "effect";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as WarehouseRepository from "@thomasfosterau/effect-biz/inventory/WarehouseRepository";

const program = Effect.gen(function* () {
  const repository = yield* WarehouseRepository.WarehouseRepository;
  yield* repository.insert(
    new Warehouse.Warehouse({
      id: yield* Id.generate(Warehouse.WarehouseId),
      name: "Example",
      extensions: {},
      audit: yield* Audit.created,
    }),
  );
  return (yield* repository.find({ search: "example" })).items.length;
});

const found = Effect.runSync(
  program.pipe(
    Effect.provide(Layer.merge(WarehouseRepository.layerMemory, Id.layer)),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("example")),
  ),
);
console.log(found); // 1
```

## Entry points

| Subpath                           | Purpose                                  |
| --------------------------------- | ---------------------------------------- |
| `./inventory/Warehouse`           | The `Warehouse` entity.                  |
| `./inventory/WarehouseEvent`      | The domain events its commands record.   |
| `./inventory/WarehouseRepository` | The persistence port, and `layerMemory`. |
