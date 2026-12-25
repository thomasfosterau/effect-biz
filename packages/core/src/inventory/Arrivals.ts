/**
 * The arrival service: what is on its way to each warehouse.
 *
 * What a purchase order, a transfer or a work order is to bring counts as
 * incoming until it is received or the document no longer names it. A host
 * without the purchasing module says here what it expects.
 *
 * See {@link Arrivals} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import * as IncomingStock from "./IncomingStock.js";
import type * as Stock from "./Stock.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "expect"] as const;

/** What a caller may do with incoming stock. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `IncomingStock::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"incoming-stock", Verb> = Authorization.catalogue({
  resource: "incoming-stock",
  entityType: IncomingStock.ENTITY,
  verbs,
});

/** The arrival service's shape. */
export interface Service {
  /**
   * Makes what a document is to bring so: all of it, each time. What it no
   * longer names is not expected any more.
   */
  readonly expect: (
    input: IncomingStock.ExpectInput,
  ) => Effect.Effect<
    ReadonlyArray<IncomingStock.IncomingStock>,
    Stock.ChangeError,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Query.Query<IncomingStock.IncomingStock>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<IncomingStock.IncomingStock>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Arrivals} service.
 *
 * @example
 * ```ts
 * import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
 *
 * console.log(Arrivals.actions.action("expect")); // "incoming-stock:expect"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Arrivals extends Context.Service<Arrivals, Service>()(
  "@effect-biz/inventory/Arrivals/Arrivals",
) {}

/** What a provider writes of {@link Arrivals}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      expect: Effect.fn("Arrivals.expect")(function* (raw) {
        const input = yield* validated(IncomingStock.ExpectInput, raw);
        yield* authorize("expect", "*");
        return yield* provider.expect(input);
      }),
      find: Effect.fn("Arrivals.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
