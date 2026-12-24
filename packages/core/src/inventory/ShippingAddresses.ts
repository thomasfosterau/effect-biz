/**
 * The port that says where the goods of a sales order go. `SalesLink` reads
 * it off the sales module's orders.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as BizError from "../BizError.js";
import type * as PartySnapshot from "../party/PartySnapshot.js";
import type * as Tenancy from "../Tenancy.js";

/** The port to whoever knows where orders go. */
export class ShippingAddresses extends Context.Service<
  ShippingAddresses,
  {
    /** Whom an order goes to, and where; `None` when nobody says. */
    readonly shipTo: (
      documentId: string,
    ) => Effect.Effect<
      Option.Option<PartySnapshot.PartySnapshot>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/inventory/ShippingAddresses/ShippingAddresses") {}

/**
 * Nobody says: a shipment has the address that it is created with, or none.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = ShippingAddresses.ShippingAddresses.use((addresses) =>
 *   addresses.shipTo("SO-1"),
 * ).pipe(
 *   Effect.provide(ShippingAddresses.layerNone),
 *   Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 * );
 * console.log(Option.isNone(Effect.runSync(program))); // true
 * ```
 */
export const layerNone: Layer.Layer<ShippingAddresses> = Layer.succeed(
  ShippingAddresses,
  ShippingAddresses.of({ shipTo: () => Effect.succeedNone }),
);
