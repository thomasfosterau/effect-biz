/** What sales orders take, for the modules that keep it, make it and ship it. */

import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as Array from "effect/Array";
import * as Option from "effect/Option";

/** Some of a variant that a line of an order takes. */
export interface Need extends Pick<SalesOrder.OrderLine, "requestedOn" | "dimensions"> {
  readonly lineId: SalesOrder.OrderLine["id"];
  readonly variantId: Product.VariantId;
  /** How much the whole line takes, in the product's own unit. */
  readonly quantity: SalesOrder.Part["quantity"];
}

/** The statuses of an order that something is still to be done for. */
const wanting: ReadonlyArray<SalesOrder.Status> = ["confirmed", "in-fulfilment"];

/** Whether an order may be fulfilled now: it is confirmed, and nothing holds it. */
export const isWanting = (order: SalesOrder.SalesOrder): boolean =>
  order.isReleased && Array.contains(wanting, order.status);

/** What an order takes from the company's own stock: a kit takes its components. */
export const needsOf = (order: SalesOrder.SalesOrder): ReadonlyArray<Need> =>
  Array.flatMap(order.lines, ({ id, kind, parts, requestedOn, dimensions }) =>
    kind === "goods" || kind === "kit"
      ? Array.flatMap(parts, ({ variantId, quantity }) =>
          Array.map(Option.toArray(variantId), (variant) => ({
            lineId: id,
            variantId: variant,
            quantity,
            dimensions,
            requestedOn: Option.orElse(requestedOn, () => order.requestedOn),
          })),
        )
      : [],
  );
