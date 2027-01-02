/**
 * How the modules read each other: through the other's services, as a system
 * principal of their own. Staff then need no more permissions than the command
 * they run, and each module may have a provider of its own.
 *
 * The host's policies must allow those principals what they read.
 * {@link policies} makes the policies from what each module exports.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";

/** What a module asks of others, and as whom. */
export interface LookUp {
  /** The name of the system principal. */
  readonly name: string;
  /** The actions that it takes, such as `party:read`. */
  readonly actions: ReadonlyArray<string>;
}

/**
 * The policies that allow what some modules ask of others. Without them,
 * whatever needs such a read is `Unavailable`.
 *
 * @example
 * ```ts
 * import * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
 * import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
 *
 * // List them with the host's own, for the `Authorizer`.
 * const policies = LookUp.policies([Sales.lookUp]);
 *
 * console.log(Sales.lookUp.name, policies.length === Sales.lookUp.actions.length);
 * // "sales.look-up" true
 * ```
 */
export const policies = (
  lookUps: ReadonlyArray<LookUp>,
): ReadonlyArray<ReturnType<typeof Auth.Policy.permit>> =>
  Array.flatMap(lookUps, ({ name, actions }) =>
    Array.map(actions, (action) =>
      Auth.Policy.permit({
        id: `${name}-${action}`,
        principal: Auth.Policy.eq(Auth.System.ref(name)),
        action: Auth.Policy.eq(Auth.Entity.ref("Action", action)),
      }),
    ),
  );
