/** The repositories of sales: they check no policy or rule and record no event. */

import { CatalogueStores } from "../../catalogue/internal/stores.js";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

const filterable = {
  companyId: "id",
  customerId: "id",
  number: "text",
  status: "text",
} as const;

const priced = { ...filterable, currency: "text", pricedOn: "text" } as const;

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, among, inside } = yield* StorageInternal.conditions;
  const quotations = yield* Repository.make({
    table: tables.quotations,
    entity: Entity.make(Quotation.ENTITY, Quotation.Quotation),
    filterable: { ...priced, validUntil: "text" },
    searchable: ["number"],
  });
  const orders = yield* Repository.make({
    table: tables.orders,
    entity: Entity.make(SalesOrder.ENTITY, SalesOrder.SalesOrder),
    filterable: { ...priced, invoicing: "text" },
    searchable: ["number"],
  });
  const returns = yield* Repository.make({
    table: tables.returns,
    entity: Entity.make(SalesReturn.ENTITY, SalesReturn.SalesReturn),
    filterable: { ...filterable, orderId: "id" },
    searchable: ["number"],
  });

  /** What quotations and orders are both found by. */
  const ofDocument = ({
    partyIds,
    salesRepIds,
    opportunityIds,
  }: Quotation.QuotationQuery | SalesOrder.SalesOrderQuery) => [
    ...StorageInternal.when(
      given(partyIds),
      (ids) =>
        sql`(${sql.or([
          among("customer_id", ids),
          among("contact_id", ids),
          inside("bill_to", ["partyId"], ids),
          inside("ship_to", ["partyId"], ids),
        ])})`,
    ),
    ...StorageInternal.when(given(salesRepIds), (ids) => among("sales_rep_id", ids)),
    ...StorageInternal.when(given(opportunityIds), (ids) => among("opportunity_id", ids)),
  ];

  return {
    quotations: {
      ...quotations,
      find: (query: Quotation.QuotationQuery, request: Page.Request = {}) =>
        quotations.findWhere(query, request, ofDocument(query)),
    },
    orders: {
      ...orders,
      find: (query: SalesOrder.SalesOrderQuery, request: Page.Request = {}) =>
        orders.findWhere(query, request, [
          ...ofDocument(query),
          ...StorageInternal.when(given(query.quotationIds), (ids) => among("quotation_id", ids)),
        ]),
    },
    returns,
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of sales over the host's database, by what they keep. */
export class SalesStores extends Context.Service<SalesStores, Repositories>()(
  "@effect-biz/orm/sales/internal/stores/SalesStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(SalesStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(SalesStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, SalesStores> =>
    Effect.map(Effect.service(SalesStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutSales<R> =
  | Exclude<R, SalesStores | CatalogueStores>
  | Layer.Services<typeof SalesStores.layer>;
