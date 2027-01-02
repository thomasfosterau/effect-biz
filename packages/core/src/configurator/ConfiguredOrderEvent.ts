/**
 * What is recorded while a sales order of configured products has its work
 * orders made.
 *
 * See {@link MoreToMake} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";

/** What an event of a sales order with configured products carries. */
export const Payload = Schema.Struct({
  /** The sales order. */
  orderId: Schema.String,
  /** The company that sells and makes what is on it. */
  companyId: Tenancy.CompanyId,
});

/** What an event of a sales order with configured products carries. */
export type Payload = typeof Payload.Type;

/**
 * A work order was made for a line, and there is more on the sales order to
 * make. Each work order is a transaction of its own, as it takes a number, so
 * this is what has the next one made.
 *
 * @example
 * ```ts
 * import * as ConfiguredOrderEvent from "@thomasfosterau/effect-biz/configurator/ConfiguredOrderEvent";
 *
 * console.log(ConfiguredOrderEvent.MoreToMake.type); // "configurator.order.more-to-make"
 * ```
 */
export const MoreToMake = DomainEvent.make("configurator.order.more-to-make", Payload);
