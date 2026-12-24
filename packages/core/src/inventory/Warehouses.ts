/**
 * The warehouse service: creates and changes a company's warehouses.
 *
 * A new warehouse has a location for each thing that happens in one: where
 * goods arrive, are kept, are inspected, are packed and are thrown away, and
 * one for what is on its way there. A warehouse is archived once it is empty.
 *
 * See {@link Warehouses} for an example.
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
import * as Address from "../Address.js";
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
import * as Company from "../Company.js";
import { refuseIf, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import { rowsOf } from "./internal/books.js";
import { violation } from "./internal/service.js";
import * as Location from "./Location.js";
import * as LocationEvent from "./LocationEvent.js";
import * as LocationRepository from "./LocationRepository.js";
import * as StockLevelRepository from "./StockLevelRepository.js";
import * as Warehouse from "./Warehouse.js";
import * as WarehouseEvent from "./WarehouseEvent.js";
import * as WarehouseRepository from "./WarehouseRepository.js";

/** What a caller may do with warehouses. */
export type { Verb };

/** The actions this service authorises, on `Warehouse::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"warehouse", Verb> = Authorization.catalogue({
  resource: "warehouse",
  entityType: Warehouse.ENTITY,
  verbs,
});

/** What a command on a warehouse or a location fails with. */
export type ChangeError =
  | Parties.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

/** The warehouse service's shape. */
export interface Service extends Omit<Crud<Warehouse.Warehouse, Warehouse.WarehouseId>, "archive"> {
  /**
   * Creates a warehouse of the current company, with its first locations. A
   * code that another of the company's has is `AlreadyExists`.
   */
  readonly create: (
    input: Warehouse.CreateInput,
  ) => Effect.Effect<
    Warehouse.Warehouse,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes a warehouse. Its defaults are locations of its own. */
  readonly update: (
    id: Warehouse.WarehouseId,
    input: Warehouse.UpdateInput,
    version?: number,
  ) => Effect.Effect<Warehouse.Warehouse, ChangeError, Parties.CallContext>;
  /** Archives an empty warehouse: nothing goes to it. One with stock is refused. */
  readonly archive: (
    id: Warehouse.WarehouseId,
    version?: number,
  ) => Effect.Effect<Warehouse.Warehouse, ChangeError, Parties.CallContext>;
}

/**
 * The {@link Warehouses} service.
 *
 * @example
 * ```ts
 * import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
 *
 * console.log(Warehouses.actions.action("create")); // "warehouse:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Warehouses extends Context.Service<Warehouses, Service>()(
  "@effect-biz/inventory/Warehouses/Warehouses",
) {}

const dependencies = Effect.all(
  {
    repository: WarehouseRepository.WarehouseRepository,
    locations: LocationRepository.LocationRepository,
    levels: StockLevelRepository.StockLevelRepository,
    companies: Company.CompanyRepository,
    formats: Address.AddressFormats,
    tools: toolkit,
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
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Warehouse.ENTITY,
    actions,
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
    const isTaken = Arr.some(
      all,
      (each) =>
        Str.toLowerCase(each.code) === Str.toLowerCase(code) && !Option.contains(id, each.id),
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
    const named = Arr.dedupe(R.values(defaults));
    const own = Arr.filter(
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
    create: Effect.fn("Warehouses.create")(function* (raw) {
      const input = yield* validated(Warehouse.CreateInput, raw);
      yield* authorize("create", "*");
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
    update: Effect.fn("Warehouses.update")(function* (id, raw, version) {
      const { defaults = {}, ...input } = yield* validated(Warehouse.UpdateInput, raw);
      yield* authorize("update", id);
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
    archive: Effect.fn("Warehouses.archive")(function* (id, version) {
      yield* authorize("archive", id);
      return yield* transact(
        Effect.gen(function* () {
          const { items } = yield* levels
            .find({ eq: { warehouseId: id, isEmpty: false } }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          if (Arr.isReadonlyArrayNonEmpty(items)) {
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

/** The {@link Warehouses} service's layer. */
export const layer: Layer.Layer<
  Warehouses,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Warehouses, Effect.map(dependencies, serviceOf));
