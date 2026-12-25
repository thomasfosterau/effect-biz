/**
 * The port that says when parties last ordered, for whatever groups them by
 * it, such as the CRM module's segments.
 *
 * The sales module answers it with `CustomerOrders.layerLastOrders`; a host whose
 * orders are elsewhere answers it itself.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as BizError from "../BizError.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import type * as Party from "./Party.js";

/** What answers when parties last ordered. */
export interface Port {
  /**
   * When each of these parties last ordered from any company of the tenant.
   * One that never has is left out. It checks no policy: its caller has.
   */
  readonly lastOrderedAt: (
    partyIds: ReadonlyArray<Party.PartyId>,
  ) => Effect.Effect<
    HashMap.HashMap<Party.PartyId, DateTime.Utc>,
    BizError.Unavailable,
    Tenancy.TenantContext
  >;
}

/** The port that says when parties last ordered. */
export class LastOrders extends Context.Service<LastOrders, Port>()(
  "@effect-biz/party/LastOrders/LastOrders",
) {}

/**
 * Nothing knows who ordered: whoever asks fails with `Unavailable`, rather
 * than being told that nobody has.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = LastOrders.LastOrders.use((orders) => orders.lastOrderedAt([]));
 * const refused = Effect.runSync(
 *   Effect.flip(program).pipe(
 *     Effect.provide(LastOrders.layerNone),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(refused.message); // "LastOrders is unavailable"
 * ```
 */
export const layerNone: Layer.Layer<LastOrders> = Layer.succeed(LastOrders, {
  lastOrderedAt: () => Effect.fail(new BizError.Unavailable({ service: "LastOrders" })),
});
