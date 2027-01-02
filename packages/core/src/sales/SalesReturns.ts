/**
 * The returns service: authorises what customers send back, receives it, and
 * settles it with a credit or a replacement.
 *
 * A return and its order change in one unit of work, so an order never has
 * more coming back than it shipped. What inventory and finance are to do is
 * in `./SalesReturnEvent`.
 *
 * See {@link SalesReturns} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Line from "./Line.js";
import type * as SalesOrders from "./SalesOrders.js";
import * as SalesReturn from "./SalesReturn.js";

const verbs = ["create", "read", "list", "approve", "reject", "receive", "complete"] as const;

/** What a caller may do with returns. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `SalesReturn::"<id>"` or
 * `SalesReturn::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"sales-return", Verb> = Authorization.catalogue({
  resource: "sales-return",
  entityType: SalesReturn.ENTITY,
  verbs,
});

type Changed = Effect.Effect<SalesReturn.SalesReturn, SalesOrders.ChangeError, Parties.CallContext>;

/** The returns service's shape. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Asks to send back some of an order that shipped, and is not back or on
   * its way (`sales.not-returnable`).
   */
  readonly request: (input: SalesReturn.RequestInput) => Changed;
  /** The one with this id. */
  readonly get: (
    id: SalesReturn.SalesReturnId,
  ) => Effect.Effect<
    SalesReturn.SalesReturn,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: SalesReturn.SalesReturnQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<SalesReturn.SalesReturn>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Lets the goods come back, if the `ApprovalGate` agrees (`sales.approval-pending`). */
  readonly approve: (id: SalesReturn.SalesReturnId, version?: number) => Changed;
  /** Refuses a return, unless some of it came back already. */
  readonly reject: (id: SalesReturn.SalesReturnId, reason?: string, version?: number) => Changed;
  /** Records what came back, all at once or in parts (`sales.more-than-authorised`). */
  readonly receive: (
    id: SalesReturn.SalesReturnId,
    input: SalesReturn.ReceiveInput,
    version?: number,
  ) => Changed;
  /**
   * Settles a return that was received. What was invoiced of it is credited,
   * less a restocking fee, and what is to be replaced becomes a draft order
   * that costs nothing.
   */
  readonly complete: (
    id: SalesReturn.SalesReturnId,
    input?: SalesReturn.CompleteInput,
    version?: number,
  ) => Changed;
}

/**
 * The {@link SalesReturns} service.
 *
 * @example
 * ```ts
 * import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
 *
 * console.log(SalesReturns.actions.action("approve")); // "sales-return:approve"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SalesReturns extends Context.Service<SalesReturns, Service>()(
  "@effect-biz/sales/SalesReturns/SalesReturns",
) {}

/**
 * What a provider writes of {@link SalesReturns}. It keeps the caller's permission in
 * its signature, as it asks for approval in the caller's name.
 */
export type Implementation = Service;

const Reason = Schema.UndefinedOr(Line.Text);

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      request: Effect.fn("SalesReturns.request")(function* (raw) {
        const input = yield* validated(SalesReturn.RequestInput, raw);
        yield* authorize("create", "*");
        return yield* provider.request(input);
      }),
      get: Effect.fn("SalesReturns.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("SalesReturns.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      approve: Effect.fn("SalesReturns.approve")(function* (id, version) {
        yield* authorize("approve", id);
        return yield* provider.approve(id, version);
      }),
      reject: Effect.fn("SalesReturns.reject")(function* (id, raw, version) {
        const reason = yield* validated(Reason, raw);
        yield* authorize("reject", id);
        return yield* provider.reject(id, reason, version);
      }),
      receive: Effect.fn("SalesReturns.receive")(function* (id, raw, version) {
        const input = yield* validated(SalesReturn.ReceiveInput, raw);
        yield* authorize("receive", id);
        return yield* provider.receive(id, input, version);
      }),
      complete: Effect.fn("SalesReturns.complete")(function* (id, raw = {}, version) {
        const input = yield* validated(SalesReturn.CompleteInput, raw);
        yield* authorize("complete", id);
        return yield* provider.complete(id, input, version);
      }),
    };
  });
