/**
 * The port that takes goods out of stock when they go back to a supplier.
 * Purchasing keeps no stock, so whoever does provides it.
 *
 * See {@link layerUntracked} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as BizError from "../BizError.js";
import type * as Product from "../catalogue/Product.js";
import type * as Quantity from "../Quantity.js";
import type * as Repository from "../Repository.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Document from "./Document.js";
import type * as PurchaseOrders from "./PurchaseOrders.js";
import type * as PurchaseReturn from "./PurchaseReturn.js";

/** Goods of a line of a return that leave. */
export interface LeavingLine {
  /** The return's line. */
  readonly id: PurchaseReturn.ReturnLineId;
  /** The variant. */
  readonly variantId: Product.VariantId;
  /** How much, in the product's base unit. */
  readonly quantity: Quantity.Quantity;
  /** Why it goes back. */
  readonly reason: Document.ReasonCode;
  /** Where in the warehouse it is, where the return says. */
  readonly locationId: PurchaseReturn.ReturnLine["locationId"];
  /** The lot or serial number of it, where the return says. */
  readonly lot: PurchaseReturn.ReturnLine["lot"];
}

/** Goods of a return that leave. */
export interface Leaving {
  /** The return. */
  readonly returnId: PurchaseReturn.PurchaseReturnId;
  /** The company whose stock it is. */
  readonly companyId: Tenancy.CompanyId;
  /** The warehouse they leave from, where the return or its order says. */
  readonly warehouseId: PurchaseReturn.PurchaseReturn["warehouseId"];
  /** What leaves. There is at least one. */
  readonly lines: ReadonlyArray<LeavingLine>;
}

/** The port that takes goods out of stock when they go back to a supplier. */
export class ReturnedGoods extends Context.Service<
  ReturnedGoods,
  {
    /**
     * Takes goods out of stock, in the unit of work that sends the return, so
     * that a refusal, such as for goods that are not there, keeps it a draft.
     */
    readonly take: (
      leaving: Leaving,
    ) => Effect.Effect<
      void,
      Exclude<PurchaseOrders.ChangeError, BizError.Forbidden>,
      Repository.WriteContext
    >;
  }
>()("@effect-biz/purchasing/ReturnedGoods/ReturnedGoods") {}

/**
 * Takes nothing out of stock, for a host that keeps none.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as ReturnedGoods from "@thomasfosterau/effect-biz/purchasing/ReturnedGoods";
 *
 * console.log(Layer.isLayer(ReturnedGoods.layerUntracked)); // true
 * ```
 */
export const layerUntracked: Layer.Layer<ReturnedGoods> = Layer.succeed(ReturnedGoods, {
  take: () => Effect.void,
});
