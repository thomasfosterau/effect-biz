/** What `Locations` does, over the stores. */

import { rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as LocationEvent from "@thomasfosterau/effect-biz/inventory/LocationEvent";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import { fieldsOf, patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import { lifecycle, lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";

const dependencies = Effect.all(
  {
    repository: InventoryStores.from("locations"),
    warehouses: InventoryStores.from("warehouses"),
    levels: InventoryStores.from("levels"),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  warehouses,
  levels,
  tools,
}: Effect.Success<typeof dependencies>): Locations.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Location.ENTITY,
    repository,
    events: LocationEvent,
    payload: LocationEvent.payloadOf,
  });

  const allIn = (warehouseId: Location.WarehouseId) =>
    rowsOf((page) => repository.find({ eq: { warehouseId }, archived: "include" }, page));

  const checkCode = Effect.fnUntraced(function* (
    all: ReadonlyArray<Location.Location>,
    code: string,
    id: Option.Option<Location.LocationId>,
  ) {
    const isTaken = Array.some(
      all,
      (each) =>
        String.toLowerCase(each.code) === String.toLowerCase(code) && !Option.contains(id, each.id),
    );
    yield* refuseIf(
      isTaken,
      () => new BizError.AlreadyExists({ entity: Location.ENTITY, key: code }),
    );
  });

  /** Refuses a parent that is archived, or that the warehouse does not have. */
  const checkParent = Effect.fnUntraced(function* (
    all: ReadonlyArray<Location.Location>,
    parentId: Location.LocationId,
  ) {
    const parent = yield* Effect.fromOption(
      Array.findFirst(all, (each) => each.id === parentId),
      () =>
        violation("unknown-location", "The warehouse has no such location", {
          locationId: parentId,
        }),
    );
    yield* refuseIf(Audit.isArchived(parent), () =>
      violation("location-archived", "Nothing goes to an archived location", {
        locationId: parentId,
      }),
    );
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Location.LocationId);
      return yield* transact(
        Effect.gen(function* () {
          const { companyId } = yield* warehouses.get(input.warehouseId);
          const all = yield* allIn(input.warehouseId);
          yield* checkCode(all, input.code, Option.none());
          if (input.parentId !== undefined) yield* checkParent(all, input.parentId);
          const { kind = "internal", isPickable = kind === "internal", isStorable = true } = input;
          return yield* insert(
            new Location.Location({
              id,
              companyId,
              warehouseId: input.warehouseId,
              parentId: Option.fromUndefinedOr(input.parentId),
              code: input.code,
              name: Option.fromUndefinedOr(input.name),
              kind,
              isPickable,
              isStorable,
              capacity: Option.fromUndefinedOr(input.capacity),
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(
        id,
        Option.fromUndefinedOr(version),
        Effect.fnUntraced(function* (location) {
          if (input.code !== undefined) {
            yield* checkCode(yield* allIn(location.warehouseId), input.code, Option.some(id));
          }

          return new Location.Location(patched(location, input));
        }),
      );
    }),
    move: Effect.fnUntraced(function* (id, parentId, version) {
      return yield* change(
        id,
        Option.fromUndefinedOr(version),
        Effect.fnUntraced(function* (location) {
          if (Option.isSome(parentId)) {
            const all = yield* allIn(location.warehouseId);
            yield* checkParent(all, parentId.value);
            if (Array.contains(Location.pathOf(Location.treeOf(all), parentId.value), id)) {
              return yield* violation("location-cycle", "A location cannot be within itself", {
                locationId: id,
              });
            }
          }

          return new Location.Location({ ...fieldsOf(location), parentId });
        }),
      );
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* transact(
        Effect.gen(function* () {
          const location = yield* repository.get(id);
          const details = { locationId: id };
          const { defaults } = yield* warehouses.get(location.warehouseId);
          if (Array.contains(Record.values(defaults), id)) {
            return yield* violation("location-is-default", "Its warehouse uses it", details);
          }
          const within = yield* repository
            .find({ parentIds: [id] }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Array.isReadonlyArrayNonEmpty(within.items)) {
            return yield* violation("location-not-empty", "There are locations in it", details);
          }
          const stock = yield* levels
            .find({ eq: { locationId: id, isEmpty: false } }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Array.isReadonlyArrayNonEmpty(stock.items)) {
            return yield* violation("location-has-stock", "There is stock in it still", details);
          }
          return yield* common.archive(id, version);
        }),
      );
    }),
  };
};

/** What `Locations` calls. */
export const locations = Effect.map(dependencies, serviceOf);
