/** The repository of bills: it checks no policy or rule and records no event. */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Settings from "@thomasfosterau/effect-biz/bills/Settings";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as ClearingEvent from "@thomasfosterau/effect-biz/bills/ClearingEvent";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import type * as BizRepository from "@thomasfosterau/effect-biz/Repository";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as BilledOrder from "./billedOrder.js";
import { OrderClearing } from "./clearing.js";
import { tables } from "./tables.js";

/** What makes a bill the same as another. */
type Numbered = Pick<Bill.Bill, "companyId" | "supplierId" | "kind" | "supplierNumber">;

/**
 * What is kept of an order, by the order's id. That there is nothing yet is
 * noted as a read, so that whoever is overtaken by the first to keep something
 * starts again.
 */
const keptByOrder = <A extends Audit.Audited & { readonly id: PurchaseOrder.PurchaseOrderId }>(
  entity: string,
  {
    getMany,
    insert,
    update,
  }: Pick<BizRepository.Port<A, A["id"]>, "getMany" | "insert" | "update">,
) => {
  /** What is kept of each of some orders, without those of which nothing is. */
  const among = (ids: ReadonlyArray<A["id"]>) =>
    Effect.tap(getMany(ids), (found) =>
      UnitOfWork.noteReads(
        entity,
        Array.map(
          Array.filter(ids, (id) => !Array.some(found, (each) => each.id === id)),
          (id) => ({ id, version: 0 }),
        ),
      ),
    );
  return {
    among,
    update,
    /** What is kept of one order, if anything. */
    of: (id: A["id"]) => Effect.map(among([id]), Array.head),
    insert: (next: A) =>
      insert(next).pipe(
        Effect.catchTag("AlreadyExists", () =>
          Effect.fail(
            new BizError.ConcurrencyConflict({ entity, id: next.id, expected: 0, actual: 1 }),
          ),
        ),
      ),
  };
};

const make = Effect.fnUntraced(function* () {
  const { sql, insideAny } = yield* StorageInternal.conditions;
  const { bills: table, settings, billedOrders, clearings } = yield* tables;
  const bills = yield* Repository.make({
    table,
    entity: Entity.make(Bill.ENTITY, Bill.Bill),
    filterable: {
      companyId: "id",
      kind: "text",
      number: "text",
      supplierId: "id",
      supplierNumber: "text",
      currency: "text",
      status: "text",
      date: "text",
      dueOn: "text",
    },
    searchable: ["number", "supplierNumber"],
  });

  const settingsRepository = yield* Repository.make({
    table: settings,
    entity: Entity.make(Settings.ENTITY, Settings.Settings),
    filterable: { companyId: "id" },
  });

  return {
    ...bills,
    settings: {
      ...settingsRepository,
      /** What a company has set, if it has set anything. */
      of: (companyId: Tenancy.CompanyId) =>
        settingsRepository.find({ eq: { companyId } }, { limit: 1 }).pipe(
          Effect.catchTag("ValidationError", Effect.die),
          Effect.map(({ items }) => Array.head(items)),
        ),
    },
    /** What approved bills have of each order, by its id. */
    billedOrders: keptByOrder(
      BilledOrder.ENTITY,
      yield* Repository.make({
        table: billedOrders,
        entity: Entity.make(BilledOrder.ENTITY, BilledOrder.BilledOrder),
        filterable: {},
      }),
    ),
    /** What came of each order, and what was put right of it, by its id. */
    clearings: keptByOrder(
      ClearingEvent.AGGREGATE,
      yield* Repository.make({
        table: clearings,
        entity: Entity.make(ClearingEvent.AGGREGATE, OrderClearing),
        filterable: {},
      }),
    ),
    find: (query: Bill.BillQuery, request: Page.Request = {}) =>
      bills.findWhere(query, request, [
        ...StorageInternal.when(Option.fromUndefinedOr(query.orderIds), (ids) =>
          insideAny("lines", [["order", "orderId"]], ids),
        ),
        ...Option.toArray(
          Option.map(Option.fromUndefinedOr(query.isDisputed), (isDisputed) =>
            isDisputed ? sql`disputed IS NOT NULL` : sql`disputed IS NULL`,
          ),
        ),
      ]),
    /** The bill that has the supplier's number already, as the unique index of it tells. */
    numbered: ({ companyId, supplierId, kind, supplierNumber }: Numbered) =>
      bills
        .findWhere({ eq: { companyId, supplierId, kind } }, { limit: 1 }, [
          sql`lower(replace(supplier_number, ' ', '')) = lower(replace(${supplierNumber}, ' ', ''))`,
          sql`voided IS NULL`,
        ])
        .pipe(
          Effect.catchTag("ValidationError", Effect.die),
          Effect.map(({ items }) => Array.head(items)),
        ),
  };
});

/** The repository of bills over the host's database. */
export class BillStore extends Context.Service<
  BillStore,
  Effect.Success<ReturnType<typeof make>>
>()("@effect-biz/orm/bills/internal/stores/BillStore") {
  /** Made once for whatever shares this layer. */
  static readonly layer = Layer.effect(BillStore, make());

  /** Gives it to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(BillStore, make());
}

/** What the host gives once an effect that asks for `R` has the store. */
export type WithoutBills<R> = Exclude<R, BillStore> | Layer.Services<typeof BillStore.layer>;
