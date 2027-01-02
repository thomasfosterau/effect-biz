/**
 * The payables service, which a provider implements: what the company owes,
 * how late it is, and what is not to be paid for now.
 *
 * A payable is made by whatever follows the document that it is for: the
 * provider's subscriber to supplier bills, or another module, through
 * `./PayableRecorder`.
 *
 * See {@link Payables} for an example.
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
import type * as Tenancy from "../Tenancy.js";
import * as Ageing from "./Ageing.js";
import * as Payable from "./Payable.js";

const verbs = ["read", "list", "hold", "release", "record"] as const;

/** What a caller may do with payables. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `Payable::"<id>"`, for the host's
 * `AuthorizationModel`. Whoever records what another module owes needs
 * `payable:record`, on `Payable::"*"`.
 */
export const actions: Authorization.Catalogue<"payable", Verb> = Authorization.catalogue({
  resource: "payable",
  entityType: Payable.ENTITY,
  verbs,
});

type Changed = Effect.Effect<Payable.Payable, Parties.CommandError, Parties.CallContext>;

/** The payables service's methods. A command given a `version` refuses any other. */
export interface Service {
  /** The one with this id. */
  readonly get: (
    id: Payable.PayableId,
  ) => Effect.Effect<
    Payable.Payable,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Payable.PayableQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Payable.Payable>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Keeps one from being paid for now. It is still owed, and ages. */
  readonly hold: (id: Payable.PayableId, reason?: string, version?: number) => Changed;
  /** Lets one that is held be paid again. */
  readonly release: (id: Payable.PayableId, version?: number) => Changed;
  /**
   * What the current company owes each payee as at a day, and how late it
   * is. It takes `payable:list`. A day that has passed is given as it is now
   * known: a bill that was approved since, and dated before, is in it.
   */
  readonly ageing: (
    input?: Ageing.AgeingInput,
  ) => Effect.Effect<
    Ageing.Ageing,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.NotFound
    | BizError.BusinessRuleViolation,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Payables} service.
 *
 * @example
 * ```ts
 * import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
 *
 * console.log(Payables.actions.action("hold")); // "payable:hold"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Payables extends Context.Service<Payables, Service>()(
  "@effect-biz/payables/Payables/Payables",
) {}

/** What a provider writes of {@link Payables}. */
export type Implementation = Provider.Methods<Service>;

const Reason = Schema.UndefinedOr(Payable.Text);

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("Payables.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Payables.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      hold: Effect.fn("Payables.hold")(function* (id, raw, version) {
        const reason = yield* validated(Reason, raw);
        yield* authorize("hold", id);
        return yield* provider.hold(id, reason, version);
      }),
      release: Effect.fn("Payables.release")(function* (id, version) {
        yield* authorize("release", id);
        return yield* provider.release(id, version);
      }),
      ageing: Effect.fn("Payables.ageing")(function* (raw = {}) {
        const input = yield* validated(Ageing.AgeingInput, raw);
        yield* authorize("list", "*");
        return yield* provider.ageing(input);
      }),
    };
  });
