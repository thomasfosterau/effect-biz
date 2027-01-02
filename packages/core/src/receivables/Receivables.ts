/**
 * The receivables service, which a provider implements: what customers owe
 * the company, how late it is, and what came of it over time.
 *
 * A receivable is made by whatever follows the document that it is for, such
 * as the provider's subscriber to invoices, and never by a caller.
 * `Allocations` settles them.
 *
 * See {@link Receivables} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Ageing from "./Ageing.js";
import * as Receivable from "./Receivable.js";
import * as Statement from "./Statement.js";

const verbs = ["read", "list"] as const;

/** What a caller may do with receivables. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Receivable::"<id>"` or `Receivable::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"receivable", Verb> = Authorization.catalogue({
  resource: "receivable",
  entityType: Receivable.ENTITY,
  verbs,
});

/** The receivables service's methods. */
export interface Service {
  /** The one with this id. */
  readonly get: (
    id: Receivable.ReceivableId,
  ) => Effect.Effect<
    Receivable.Receivable,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Receivable.ReceivableQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Receivable.Receivable>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * What each customer owes the current company as at a day, and how late it
   * is. It takes `receivable:list`. A day that has passed is given as it is
   * now known: an invoice that was issued since, and dated before, is in it.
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
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * What a customer owed the current company at the start of a period, what
   * happened in it, and what they owed at the end. It takes
   * `receivable:list`. What was set against what changes no balance, and is
   * not in it: `Allocations.find` has that.
   */
  readonly statement: (
    input: Statement.StatementInput,
  ) => Effect.Effect<
    Statement.Statement,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.NotFound
    | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Receivables} service.
 *
 * @example
 * ```ts
 * import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
 *
 * console.log(Receivables.actions.action("list")); // "receivable:list"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Receivables extends Context.Service<Receivables, Service>()(
  "@effect-biz/receivables/Receivables/Receivables",
) {}

/** What a provider writes of {@link Receivables}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("Receivables.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Receivables.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      ageing: Effect.fn("Receivables.ageing")(function* (raw = {}) {
        const input = yield* validated(Ageing.AgeingInput, raw);
        yield* authorize("list", "*");
        return yield* provider.ageing(input);
      }),
      statement: Effect.fn("Receivables.statement")(function* (raw) {
        const input = yield* validated(Statement.StatementInput, raw);
        yield* authorize("list", "*");
        return yield* provider.statement(input);
      }),
    };
  });
