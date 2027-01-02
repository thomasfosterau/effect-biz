/**
 * Requests for quotation and purchase orders on a supplier's timeline.
 *
 * See {@link source} for an example.
 *
 * @module
 */

import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Timelines from "../internal/timelines.js";
import { PurchasingStores, type WithoutPurchasing } from "./internal/stores.js";

const NAME = "purchasing";

const requestKind = {
  type: `${NAME}.rfq`,
  title: "Request for quotation",
  entity: RequestForQuotation.ENTITY,
};

/** What a request went through, once the suppliers were asked. */
const ofRequest = (request: RequestForQuotation.RequestForQuotation) =>
  Timelines.entriesOf(
    requestKind,
    request,
    Option.isNone(request.sent)
      ? []
      : [...Timelines.marked("sent", request.sent), ...Timelines.marked("closed", request.closed)],
  );

const orderKind = {
  type: `${NAME}.order`,
  title: "Purchase order",
  entity: PurchaseOrder.ENTITY,
};

/** What came of an order at once; what was inspected after is the company's own affair. */
const delivered = (
  { kind, at }: PurchaseOrder.Receipt,
  index: number,
): ReadonlyArray<Timelines.Happening> =>
  kind === "inspected" ? [] : [{ key: `delivered.${index}`, what: "delivered", at }];

/** What an order went through, once the supplier had it. */
const ofOrder = (order: PurchaseOrder.PurchaseOrder) =>
  Timelines.entriesOf(
    orderKind,
    order,
    Option.isNone(order.sent)
      ? []
      : [
          ...Timelines.marked("sent", order.sent),
          ...Array.flatMap(order.receipts, delivered),
          ...Timelines.marked("cancelled", order.cancelled),
          ...Timelines.marked("closed", order.closed),
        ],
  );

/**
 * What a party was asked for and supplied, for the timeline. The record of
 * each entry is the document, and its title the document's number and what
 * happened:
 *
 * - `"purchasing.rfq-sent"` and `-closed`;
 * - `"purchasing.order-sent"`, `-delivered` for each time that some of it
 *   came, `-cancelled` and `-closed`.
 *
 * One that was never sent is not on it. Whoever may read the timeline sees
 * them, whatever the policies on purchasing say, so no entry has a price, a
 * reason, a note or another supplier.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PurchasingTimeline from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingTimeline";
 *
 * // Give it to the CRM's layer, whose timeline shows it with the activities.
 * export const sources = Effect.all([PurchasingTimeline.source], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(sources)); // true
 * ```
 */
export const source: Effect.Effect<
  TimelineSource.TimelineSource,
  never,
  WithoutPurchasing<never>
> = Effect.map(Effect.service(PurchasingStores), ({ requests, orders }) =>
  Timelines.source(NAME, [
    Timelines.part(requests.latest, ofRequest),
    Timelines.part(orders.latest, ofOrder),
  ]),
).pipe(PurchasingStores.provide);
