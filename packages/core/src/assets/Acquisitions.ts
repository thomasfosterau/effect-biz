/**
 * Makes assets of stock: a service apart from `Assets`, for a host that keeps
 * inventory, which a provider implements.
 *
 * See {@link Acquisitions} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Asset from "./Asset.js";
import * as Assets from "./Assets.js";

/** The service's methods. */
export interface Service {
  /**
   * Takes goods of the current company out of stock, and adds them to the
   * register as one asset, both or neither. What they were worth as they left
   * is its cost, so that inventory and the register say the same.
   *
   * A line of a stock receipt makes one asset: given again, this changes
   * nothing and gives that one. Goods whose cost is a guess, as they were
   * issued before they came in, are refused (`assets.cost-unknown`).
   */
  readonly capitalise: (
    input: Asset.CapitaliseInput,
  ) => Effect.Effect<
    Asset.Asset,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Acquisitions} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Acquisitions from "@thomasfosterau/effect-biz/assets/Acquisitions";
 * import type * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
 *
 * // All that came on a line of a receipt, as one asset.
 * export const keep = (receipt: StockReceipt.StockReceipt, line: StockReceipt.ReceiptLine) =>
 *   Acquisitions.Acquisitions.use((acquisitions) =>
 *     acquisitions.capitalise({
 *       goods: { kind: "receipt", receiptId: receipt.id, lineId: line.id },
 *       category: "computers",
 *       description: "Laptop",
 *     }),
 *   );
 *
 * console.log(Effect.isEffect(Acquisitions.Acquisitions)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Acquisitions extends Context.Service<Acquisitions, Service>()(
  "@effect-biz/assets/Acquisitions/Acquisitions",
) {}

/** What a provider writes of {@link Acquisitions}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, Assets.actions);
    return {
      capitalise: Effect.fn("Acquisitions.capitalise")(function* (raw) {
        const input = yield* validated(Asset.CapitaliseInput, raw);
        yield* authorize("capitalise", "*");
        return yield* provider.capitalise(input);
      }),
    };
  });
