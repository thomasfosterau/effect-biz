/** What `Warehouses` does, over the stores. */

import { rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as LocationEvent from "@thomasfosterau/effect-biz/inventory/LocationEvent";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as WarehouseEvent from "@thomasfosterau/effect-biz/inventory/WarehouseEvent";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import { patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import { lifecycle, lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";

const dependencies = Effect.all(
  {
    repository: InventoryStores.from("warehouses"),
    locations: InventoryStores.from("locations"),
    levels: InventoryStores.from("levels"),
    companies: Company.CompanyRepository,
    formats: Address.AddressFormats,
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

/** The locations a warehouse starts with. */
const firstLocations = {
  stock: { code: "STOCK", kind: "internal" },
  receiving: { code: "RECEIVING", kind: "receiving" },
  shipping: { code: "SHIPPING", kind: "shipping" },
  quality: { code: "QUALITY", kind: "quality" },
  scrap: { code: "SCRAP", kind: "scrap" },
  transit: { code: "TRANSIT", kind: "transit" },
} as const satisfies Record<
  keyof Warehouse.Defaults,
  { readonly code: string; readonly kind: Location.Kind }
>;

const serviceOf = ({
  repository,
  locations,
  levels,
  companies,
  formats,
  tools,
}: Effect.Success<typeof dependencies>): Warehouses.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Warehouse.ENTITY,
    repository,
    events: WarehouseEvent,
    payload: WarehouseEvent.payloadOf,
  });

  /** Refuses a code that another warehouse of the company has. */
  const checkCode = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    code: string,
    id: Option.Option<Warehouse.WarehouseId>,
  ) {
    const all = yield* rowsOf((page) =>
      repository.find({ eq: { companyId }, archived: "include" }, page),
    );
    const isTaken = Array.some(
      all,
      (each) =>
        String.toLowerCase(each.code) === String.toLowerCase(code) && !Option.contains(id, each.id),
    );
    yield* refuseIf(
      isTaken,
      () => new BizError.AlreadyExists({ entity: Warehouse.ENTITY, key: code }),
    );
  });

  /** Refuses defaults that are archived, or another warehouse's. */
  const checkDefaults = Effect.fnUntraced(function* (
    warehouseId: Warehouse.WarehouseId,
    defaults: Warehouse.Warehouse["defaults"],
  ) {
    const named = Array.dedupe(Record.values(defaults));
    const own = Array.filter(
      yield* locations.getMany(named),
      (each) => each.warehouseId === warehouseId && !Audit.isArchived(each),
    );
    yield* refuseIf(own.length < named.length, () =>
      violation("unknown-location", "Its defaults are locations of its own that are not archived", {
        warehouseId,
      }),
    );
  });

  const checkAddress = (address: Address.Address) => Effect.fromResult(formats.validate(address));

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Warehouse.WarehouseId);
      const ids = yield* Effect.all(
        {
          stock: generate(Location.LocationId),
          receiving: generate(Location.LocationId),
          shipping: generate(Location.LocationId),
          quality: generate(Location.LocationId),
          scrap: generate(Location.LocationId),
          transit: generate(Location.LocationId),
        },
        { concurrency: 1 },
      );
      return yield* transact(
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          yield* checkCode(companyId, input.code, Option.none());
          const address = yield* input.address === undefined
            ? Effect.succeedNone
            : Effect.asSome(checkAddress(input.address));
          const audit = yield* Audit.created;
          const warehouse = yield* insert(
            new Warehouse.Warehouse({
              id,
              companyId,
              code: input.code,
              name: input.name,
              address,
              timeZone: input.timeZone ?? company.timeZone,
              defaults: ids,
              audit,
            }),
          );
          yield* Effect.forEach(
            ["stock", "receiving", "shipping", "quality", "scrap", "transit"] as const,
            Effect.fnUntraced(function* (use) {
              const location = new Location.Location({
                id: ids[use],
                companyId,
                warehouseId: id,
                parentId: Option.none(),
                code: firstLocations[use].code,
                name: Option.none(),
                kind: firstLocations[use].kind,
                isPickable: use === "stock",
                isStorable: true,
                capacity: Option.none(),
                audit,
              });
              yield* locations.insert(location).pipe(Effect.catchTag("AlreadyExists", Effect.die));
              yield* tools.recorder.record(
                LocationEvent.Created.of({
                  aggregate: { kind: Location.ENTITY, id: location.id, version: 1 },
                  payload: LocationEvent.payloadOf(location),
                }),
              );
            }),
            { concurrency: 1, discard: true },
          );

          return warehouse;
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, { defaults = {}, ...input }, version) {
      return yield* change(
        id,
        Option.fromUndefinedOr(version),
        Effect.fnUntraced(function* (warehouse) {
          if (input.code !== undefined) {
            yield* checkCode(warehouse.companyId, input.code, Option.some(id));
          }
          yield* Effect.forEach(Option.toArray(input.address ?? Option.none()), checkAddress, {
            concurrency: 1,
            discard: true,
          });
          const next = { ...warehouse.defaults, ...defaults };
          yield* checkDefaults(id, next);

          return new Warehouse.Warehouse({ ...patched(warehouse, input), defaults: next });
        }),
      );
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* transact(
        Effect.gen(function* () {
          const { items } = yield* levels
            .find({ eq: { warehouseId: id, isEmpty: false } }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Array.isReadonlyArrayNonEmpty(items)) {
            return yield* violation("warehouse-has-stock", "There is stock in it still", {
              warehouseId: id,
            });
          }
          return yield* common.archive(id, version);
        }),
      );
    }),
  };
};

/** What `Warehouses` calls. */
export const warehouses = Effect.map(dependencies, serviceOf);
