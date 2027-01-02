/**
 * Quotations, sales orders and returns on a customer's timeline.
 *
 * See {@link source} for an example.
 *
 * @module
 */

import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Timelines from "../internal/timelines.js";
import { SalesStores, type WithoutSales } from "./internal/stores.js";

const NAME = "sales";

const quotationKind = {
  type: `${NAME}.quotation`,
  title: "Quotation",
  entity: Quotation.ENTITY,
};

/** What each revision of a quotation went through, the earlier ones included. */
const ofQuotation = (quotation: Quotation.Quotation) =>
  Timelines.entriesOf(
    quotationKind,
    quotation,
    Array.flatMap(
      [...quotation.revisions, quotation],
      ({ revision, status, sent, closed }): ReadonlyArray<Timelines.Happening> =>
        Array.map(
          [...Timelines.marked("sent", sent), ...Timelines.marked(status, closed)],
          (each) => ({ ...each, key: `${revision}.${each.key}` }),
        ),
    ),
  );

const orderKind = { type: `${NAME}.order`, title: "Order", entity: SalesOrder.ENTITY };

/** What an order went through, once it was confirmed. */
const ofOrder = (order: SalesOrder.SalesOrder) =>
  Timelines.entriesOf(
    orderKind,
    order,
    Option.isNone(order.confirmed)
      ? []
      : [
          ...Timelines.marked("confirmed", order.confirmed),
          ...Timelines.marked("fulfilled", order.fulfilled),
          ...Timelines.marked("cancelled", order.cancelled),
          ...Timelines.marked("closed", order.closed),
        ],
  );

const returnKind = { type: `${NAME}.return`, title: "Return", entity: SalesReturn.ENTITY };

const ofReturn = (each: SalesReturn.SalesReturn) =>
  Timelines.entriesOf(returnKind, each, [
    { key: "requested", what: "requested", at: each.audit.createdAt },
    ...Timelines.marked("approved", each.approved),
    ...Timelines.marked(each.status, each.closed),
  ]);

/**
 * What a party bought, for the timeline. The record of each entry is the
 * document, and its title the document's number and what happened:
 *
 * - `"sales.quotation-sent"`, `-accepted`, `-declined` and `-expired`, of each
 *   revision;
 * - `"sales.order-confirmed"`, `-fulfilled`, `-cancelled` and `-closed`, of an
 *   order that was confirmed;
 * - `"sales.return-requested"`, `-approved`, `-completed` and `-rejected`.
 *
 * Whoever may read the timeline sees them, whatever the policies on sales
 * say, so no entry has a price, a reason or a note.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SalesTimeline from "@thomasfosterau/effect-biz-orm/sales/SalesTimeline";
 *
 * // Give it to the CRM's layer, whose timeline shows it with the activities.
 * export const sources = Effect.all([SalesTimeline.source], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(sources)); // true
 * ```
 */
export const source: Effect.Effect<
  TimelineSource.TimelineSource,
  never,
  WithoutSales<never>
> = Effect.map(Effect.service(SalesStores), ({ quotations, orders, returns }) =>
  Timelines.source(NAME, [
    Timelines.part(quotations.latest, ofQuotation),
    Timelines.part(orders.latest, ofOrder),
    Timelines.part(returns.latest, ofReturn),
  ]),
).pipe(SalesStores.provide);
