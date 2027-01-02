/**
 * Takes goods out of stock for another module, and says what they were worth.
 *
 * It is for modules and not for people, so that neither web API serves it: on
 * its own it would leave the books with goods that are nowhere.
 *
 * See {@link Withdrawals} for an example.
 *
 * @module
 */

import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Stock from "./Stock.js";
import * as Withdrawal from "./Withdrawal.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** The service's shape. */
export interface Service {
  /**
   * Takes goods of the current company out of stock. Run it in the unit of
   * work that makes something of them, so that it is both or neither. It may
   * be called again for the same goods: whoever calls it sees that it isn't.
   *
   * It refuses goods that were not accepted (`inventory.not-accepted`), and
   * those whose cost is a guess as they were not there when they left
   * (`inventory.cost-unknown`). What is set aside for somebody, or is not
   * there, is refused as `Stock.post` refuses it.
   */
  readonly withdraw: (
    input: Withdrawal.Input,
  ) => Effect.Effect<
    Withdrawal.Withdrawn,
    Stock.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Withdrawals} service.
 *
 * @example
 * ```ts
 * import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
 *
 * // What a caller needs to be allowed, on stock.
 * console.log(Stock.actions.action("withdraw")); // "stock:withdraw"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Withdrawals extends Context.Service<Withdrawals, Service>()(
  "@effect-biz/inventory/Withdrawals/Withdrawals",
) {}

/** What a provider writes of {@link Withdrawals}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, Stock.actions);
    return {
      withdraw: Effect.fn("Withdrawals.withdraw")(function* (raw) {
        const input = yield* validated(Withdrawal.Input, raw);
        yield* authorize("withdraw", "*");
        return yield* provider.withdraw(input);
      }),
    };
  });
