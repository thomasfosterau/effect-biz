/** What `Stores` and `Registers` do, over their tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import { Tills } from "@thomasfosterau/effect-biz/pos/ProviderInternal";
import * as Register from "@thomasfosterau/effect-biz/pos/Register";
import * as RegisterEvent from "@thomasfosterau/effect-biz/pos/RegisterEvent";
import type * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as Store from "@thomasfosterau/effect-biz/pos/Store";
import * as StoreEvent from "@thomasfosterau/effect-biz/pos/StoreEvent";
import type * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
import {
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { asSystem } from "../../internal/asSystem.js";
import { posLookUp } from "./lookUp.js";
import { PosStores } from "./repositories.js";

const dependencies = Effect.all(
  {
    repositories: PosStores,
    tools: lifecycleTools,
    warehouses: Warehouses.Warehouses,
    locations: Locations.Locations,
    priceLists: PriceLists.PriceLists,
  },
  { concurrency: 1 },
);

/** Refuses a code that something else has, archived or not. */
const checkCode = <E, R>(
  entity: string,
  code: Store.Code,
  found: Effect.Effect<{ readonly items: ReadonlyArray<{ readonly id: string }> }, E, R>,
  self: Option.Option<string> = Option.none(),
) =>
  Effect.flatMap(found, ({ items }) =>
    refuseIf(
      Array.some(items, ({ id }) => !Option.contains(self, id)),
      () => new BizError.AlreadyExists({ entity, key: code }),
    ),
  );

const storesOf = ({
  repositories: { stores, registers },
  tools,
  warehouses,
  locations,
  priceLists,
}: Effect.Success<typeof dependencies>): Stores.Implementation => {
  const { transact, insert, change, generate, archive, ...common } = lifecycle(tools, {
    entity: Store.ENTITY,
    repository: stores,
    events: StoreEvent,
    payload: StoreEvent.payloadOf,
  });

  const withCode = (companyId: Tenancy.CompanyId, code: Store.Code) =>
    stores.find({ eq: { companyId, code }, archived: "include" }, { limit: 1 });

  /** Where a store sells from: a place in a warehouse of its company that orders are picked from. */
  const placeOf = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    warehouseId: Location.WarehouseId,
    given?: Location.LocationId,
  ) {
    const as = asSystem(posLookUp.name, "Warehouses");
    const warehouse = yield* as(warehouses.get(warehouseId));
    yield* refuseIf(warehouse.companyId !== companyId || Audit.isArchived(warehouse), () =>
      BizError.invalid(["warehouseId"], "Not an active warehouse of the company"),
    );
    const locationId = given ?? warehouse.defaults.stock;
    const location = yield* asSystem(posLookUp.name, "Locations")(locations.get(locationId));
    yield* refuseIf(
      location.warehouseId !== warehouseId ||
        location.kind !== "internal" ||
        !location.isPickable ||
        Audit.isArchived(location),
      () =>
        BizError.invalid(
          ["locationId"],
          "Not an active location of the warehouse that orders are picked from",
        ),
    );

    return { warehouseId, locationId };
  });

  /** What a store takes from its price list. */
  const pricesOf = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    priceListId: PriceList.PriceListId,
  ) {
    const list = yield* asSystem(posLookUp.name, "PriceLists")(priceLists.get(priceListId));
    yield* refuseIf(list.companyId !== companyId || Audit.isArchived(list), () =>
      BizError.invalid(["priceListId"], "Not an active price list of the company"),
    );

    return { priceListId, currency: list.currency, isTaxInclusive: list.isTaxInclusive };
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* ({ code, name, warehouseId, locationId, priceListId }) {
      const id = yield* generate(Store.StoreId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* transact(
        Effect.gen(function* () {
          yield* checkCode(Store.ENTITY, code, withCode(companyId, code));
          return yield* insert(
            new Store.Store({
              id,
              companyId,
              code,
              name,
              ...(yield* placeOf(companyId, warehouseId, locationId)),
              ...(yield* pricesOf(companyId, priceListId)),
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: (id, { warehouseId, locationId, priceListId, ...named }, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.gen(function* () {
          const { companyId, currency } = current;
          const { code } = named;
          if (code !== undefined) {
            yield* checkCode(Store.ENTITY, code, withCode(companyId, code), Option.some(id));
          }
          const place =
            warehouseId === undefined && locationId === undefined
              ? {}
              : yield* placeOf(companyId, warehouseId ?? current.warehouseId, locationId);
          const prices = priceListId === undefined ? {} : yield* pricesOf(companyId, priceListId);
          yield* refuseIf("currency" in prices && prices.currency !== currency, () =>
            Tills.violation("price-list-currency", "A store sells in one currency", {
              storeId: id,
              currency,
            }),
          );

          return new Store.Store(patched(current, { ...named, ...place, ...prices }));
        }),
      ),
    archive: (id, version) =>
      transact(
        Effect.gen(function* () {
          const { items } = yield* registers
            .find({ eq: { storeId: id } }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          yield* refuseIf(Array.isReadonlyArrayNonEmpty(items), () =>
            Tills.violation("store-in-use", "It has registers that are not archived", {
              storeId: id,
            }),
          );
          return yield* archive(id, version);
        }),
      ),
  };
};

const registersOf = ({
  repositories: { stores, registers },
  tools,
}: Effect.Success<typeof dependencies>): Registers.Implementation => {
  const { transact, insert, change, generate, archive, restore, ...common } = lifecycle(tools, {
    entity: Register.ENTITY,
    repository: registers,
    events: RegisterEvent,
    payload: RegisterEvent.payloadOf,
  });

  const withCode = (storeId: Store.StoreId, code: Store.Code) =>
    registers.find({ eq: { storeId, code }, archived: "include" }, { limit: 1 });

  /**
   * Keeps a store from being archived until the open unit of work commits, by
   * writing it again. An archived one refuses that.
   */
  const hold = (storeId: Store.StoreId) => Effect.flatMap(stores.get(storeId), stores.update);

  return {
    ...common,
    create: Effect.fnUntraced(function* ({ storeId, code, name }) {
      const id = yield* generate(Register.RegisterId);
      return yield* transact(
        Effect.gen(function* () {
          const { companyId } = yield* hold(storeId);
          yield* checkCode(Register.ENTITY, code, withCode(storeId, code));
          return yield* insert(
            new Register.Register({
              id,
              companyId,
              storeId,
              code,
              name,
              shiftId: Option.none(),
              shifts: 0,
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.gen(function* () {
          const { code } = input;
          if (code !== undefined) {
            yield* checkCode(
              Register.ENTITY,
              code,
              withCode(current.storeId, code),
              Option.some(id),
            );
          }

          return new Register.Register(patched(current, input));
        }),
      ),
    archive: (id, version) =>
      transact(
        Effect.gen(function* () {
          const { shiftId, audit } = yield* registers.get(id);
          yield* refuseIf(Option.isSome(shiftId), () =>
            Tills.violation("shift-open", "A shift is open on it", { registerId: id }),
          );
          // At the version just read, so that a shift opened meanwhile is a conflict.
          return yield* archive(id, version ?? audit.version);
        }),
      ),
    restore: (id, version) =>
      transact(
        Effect.gen(function* () {
          yield* hold((yield* registers.get(id)).storeId);
          return yield* restore(id, version);
        }),
      ),
  };
};

/** What `Stores` calls. */
export const stores = Effect.map(dependencies, storesOf);

/** What `Registers` calls. */
export const registers = Effect.map(dependencies, registersOf);
