/**
 * The location service: the zones, aisles and bins of a warehouse.
 *
 * Locations are a tree. Moving one takes all that is within it along, and
 * the stock in them stays where it is. A location is archived once it and
 * all that is within it are empty.
 *
 * See {@link Locations} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  type Verb,
  verbs,
} from "../catalogue/internal/service.js";
import { fieldsOf } from "../internal/copying.js";
import { refuseIf, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import { rowsOf } from "./internal/books.js";
import { violation } from "./internal/service.js";
import * as Location from "./Location.js";
import * as LocationEvent from "./LocationEvent.js";
import * as LocationRepository from "./LocationRepository.js";
import * as StockLevelRepository from "./StockLevelRepository.js";
import * as WarehouseRepository from "./WarehouseRepository.js";
import type * as Warehouses from "./Warehouses.js";

/** What a caller may do with locations. */
export type { Verb };

/** The actions this service authorises, on `StockLocation::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-location", Verb> = Authorization.catalogue({
  resource: "stock-location",
  entityType: Location.ENTITY,
  verbs,
});

/** What a command on a location gives. */
type Changed = Effect.Effect<Location.Location, Warehouses.ChangeError, Parties.CallContext>;

/** The location service's shape. */
export interface Service extends Omit<
  Crud<Location.Location, Location.LocationId, LocationRepository.LocationQuery>,
  "archive"
> {
  /** Creates a location. A code that another of the warehouse's has is `AlreadyExists`. */
  readonly create: (input: Location.CreateInput) => Changed;
  /** Changes a location, but not where it is: `move` does that. */
  readonly update: (
    id: Location.LocationId,
    input: Location.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Puts a location, and all that is within it, within another of the same
   * warehouse, or at its root. It takes `stock-location:update`.
   */
  readonly move: (
    id: Location.LocationId,
    parentId: Option.Option<Location.LocationId>,
    version?: number,
  ) => Changed;
  /**
   * Archives an empty location that has nothing active within it. One with
   * stock, or that its warehouse uses by default, is refused.
   */
  readonly archive: (id: Location.LocationId, version?: number) => Changed;
}

/**
 * The {@link Locations} service.
 *
 * @example
 * ```ts
 * import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
 *
 * console.log(Locations.actions.action("archive")); // "stock-location:archive"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Locations extends Context.Service<Locations, Service>()(
  "@effect-biz/inventory/Locations/Locations",
) {}

const dependencies = Effect.all(
  {
    repository: LocationRepository.LocationRepository,
    warehouses: WarehouseRepository.WarehouseRepository,
    levels: StockLevelRepository.StockLevelRepository,
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  warehouses,
  levels,
  tools,
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Location.ENTITY,
    actions,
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
    const isTaken = Arr.some(
      all,
      (each) =>
        Str.toLowerCase(each.code) === Str.toLowerCase(code) && !Option.contains(id, each.id),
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
      Arr.findFirst(all, (each) => each.id === parentId),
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
    create: Effect.fn("Locations.create")(function* (raw) {
      const input = yield* validated(Location.CreateInput, raw);
      yield* authorize("create", "*");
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
    update: Effect.fn("Locations.update")(function* (id, raw, version) {
      const input = yield* validated(Location.UpdateInput, raw);
      yield* authorize("update", id);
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
    move: Effect.fn("Locations.move")(function* (id, parentId, version) {
      yield* authorize("update", id);
      return yield* change(
        id,
        Option.fromUndefinedOr(version),
        Effect.fnUntraced(function* (location) {
          if (Option.isSome(parentId)) {
            const all = yield* allIn(location.warehouseId);
            yield* checkParent(all, parentId.value);
            if (Arr.contains(Location.pathOf(Location.treeOf(all), parentId.value), id)) {
              return yield* violation("location-cycle", "A location cannot be within itself", {
                locationId: id,
              });
            }
          }
          return new Location.Location({ ...fieldsOf(location), parentId });
        }),
      );
    }),
    archive: Effect.fn("Locations.archive")(function* (id, version) {
      yield* authorize("archive", id);
      return yield* transact(
        Effect.gen(function* () {
          const location = yield* repository.get(id);
          const details = { locationId: id };
          const { defaults } = yield* warehouses.get(location.warehouseId);
          if (Arr.contains(R.values(defaults), id)) {
            return yield* violation("location-is-default", "Its warehouse uses it", details);
          }
          const within = yield* repository
            .find({ parentIds: [id] }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Arr.isReadonlyArrayNonEmpty(within.items)) {
            return yield* violation("location-not-empty", "There are locations in it", details);
          }
          const stock = yield* levels
            .find({ eq: { locationId: id, isEmpty: false } }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Arr.isReadonlyArrayNonEmpty(stock.items)) {
            return yield* violation("location-has-stock", "There is stock in it still", details);
          }
          return yield* common.archive(id, version);
        }),
      );
    }),
  };
};

/** The {@link Locations} service's layer. */
export const layer: Layer.Layer<
  Locations,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Locations, Effect.map(dependencies, serviceOf));
