/**
 * The service of returns to suppliers: drafts what goes back of an order, and
 * sends it.
 *
 * Sending a return takes its goods out of stock, through the
 * `./ReturnedGoods` port, and lowers what may be billed of the order, all in
 * one unit of work.
 *
 * See {@link PurchaseReturns} for an example.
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
import type * as Provider from "../Provider.js";
import * as Document from "./Document.js";
import type * as PurchaseOrders from "./PurchaseOrders.js";
import type * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as PurchaseReturn from "./PurchaseReturn.js";

const verbs = ["create", "read", "list", "update", "send", "cancel"] as const;

/** What a caller may do with returns. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseReturn::"<id>"` or
 * `PurchaseReturn::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-return", Verb> = Authorization.catalogue({
  resource: "purchase-return",
  entityType: PurchaseReturn.ENTITY,
  verbs,
});

type Id = PurchaseReturn.PurchaseReturnId;

type Changed = Effect.Effect<
  PurchaseReturn.PurchaseReturn,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/** The service's shape. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Drafts a return of some of an order that was accepted and is not back
   * with the supplier (`purchasing.more-than-accepted`). A draft sets nothing
   * aside.
   */
  readonly create: (input: PurchaseReturn.CreateInput) => Changed;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    PurchaseReturn.PurchaseReturn,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PurchaseReturn.PurchaseReturnQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PurchaseReturn.PurchaseReturn>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /** Changes a draft. */
  readonly update: (id: Id, input: PurchaseReturn.UpdateInput, version?: number) => Changed;
  /**
   * Records that the goods left: takes them out of stock, and off what the
   * order may be billed for. Nothing changes when they are not there.
   */
  readonly send: (id: Id, version?: number) => Changed;
  /** Gives up a draft. */
  readonly cancel: (id: Id, reason?: string, version?: number) => Changed;
}

/**
 * The {@link PurchaseReturns} service.
 *
 * @example
 * ```ts
 * import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
 *
 * console.log(PurchaseReturns.actions.action("send")); // "purchase-return:send"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseReturns extends Context.Service<PurchaseReturns, Service>()(
  "@effect-biz/purchasing/PurchaseReturns/PurchaseReturns",
) {}

/** What a provider writes of {@link PurchaseReturns}. */
export type Implementation = Provider.Methods<Service>;

const Reason = Schema.UndefinedOr(Document.Text);

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("PurchaseReturns.create")(function* (raw) {
        const input = yield* validated(PurchaseReturn.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("PurchaseReturns.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PurchaseReturns.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("PurchaseReturns.update")(function* (id, raw, version) {
        const input = yield* validated(PurchaseReturn.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      send: Effect.fn("PurchaseReturns.send")(function* (id, version) {
        yield* authorize("send", id);
        return yield* provider.send(id, version);
      }),
      cancel: Effect.fn("PurchaseReturns.cancel")(function* (id, raw, version) {
        const reason = yield* validated(Reason, raw);
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, reason, version);
      }),
    };
  });
