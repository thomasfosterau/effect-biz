/** The repository of bills: it checks no policy or rule and records no event. */

import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** What makes a bill the same as another. */
type Numbered = Pick<Bill.Bill, "companyId" | "supplierId" | "kind" | "supplierNumber">;

const make = Effect.fnUntraced(function* () {
  const { sql, insideAny } = yield* StorageInternal.conditions;
  const bills = yield* Repository.make({
    table: (yield* tables).bills,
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

  return {
    ...bills,
    find: (query: Bill.BillQuery, request: Page.Request = {}) =>
      bills.findWhere(
        query,
        request,
        StorageInternal.when(Option.fromUndefinedOr(query.orderIds), (ids) =>
          insideAny("lines", [["order", "orderId"]], ids),
        ),
      ),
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
