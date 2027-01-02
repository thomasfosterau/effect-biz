/**
 * What a provider of a domain service is written as.
 *
 * An application calls the service, such as `./ledger/Accounts`, and a
 * provider keeps what it is about, in a database or in somebody else's
 * system. Each service has a `make` that turns an {@link Implementation} into
 * it, and checks each input and each caller first, so that no provider can
 * forget to.
 *
 * It needs the optional peer `@thomasfosterau/effect-auth`.
 *
 * See {@link Implementation} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Effect from "effect/Effect";
import type * as BizError from "./BizError.js";

/** What a provider says of itself. */
export interface Capabilities {
  /**
   * Whether it refuses a command on an entity that is not at the revision
   * given. When it does not, a command that is given one is `Unsupported`.
   */
  readonly comparesRevisions: boolean;
}

/** An effect, without the permission that it asks for. */
type Allowed<Called> =
  Called extends Effect.Effect<infer A, infer E, infer R>
    ? Effect.Effect<A, Exclude<E, BizError.Forbidden>, Exclude<R, Auth.Authorizer.CurrentPrincipal>>
    : never;

/** A service's methods, and the effects among its members, without the permission each asks for. */
export type Methods<Service> = {
  readonly [Name in keyof Service]: Service[Name] extends (...args: infer Args) => infer Called
    ? (...args: Args) => Allowed<Called>
    : Allowed<Service[Name]>;
};

/**
 * What a provider writes of a service: its methods, called only by those who
 * may, with input that was checked.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as BizError from "@thomasfosterau/effect-biz/BizError";
 * import type * as Provider from "@thomasfosterau/effect-biz/Provider";
 * import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
 *
 * const unsupported = (feature: string) =>
 *   Effect.fail(new BizError.Unsupported({ service: "Example", feature }));
 *
 * const implementation: Provider.Implementation<Balances.Service> = {
 *   comparesRevisions: false,
 *   trialBalance: () => unsupported("trial balance"),
 *   byDimension: () => unsupported("dimensions"),
 *   activity: () => unsupported("activity"),
 * };
 *
 * const layer = Layer.effect(Balances.Balances, Balances.make(implementation));
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export type Implementation<Service> = Capabilities & Methods<Service>;
