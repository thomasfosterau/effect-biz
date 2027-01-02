/**
 * The allocations service, which a provider implements: it sets customers'
 * credits against what they owe, and undoes that.
 *
 * See {@link Allocations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import * as Allocation from "./Allocation.js";
import * as Receivables from "./Receivables.js";

const verbs = ["create", "read", "list", "undo"] as const;

/** What a caller may do with allocations. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Allocation::"<id>"` or `Allocation::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"allocation", Verb> = Authorization.catalogue({
  resource: "allocation",
  entityType: Allocation.ENTITY,
  verbs,
});

type Changed = Effect.Effect<
  Allocation.Allocation,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** The allocations service's methods. */
export interface Service {
  /**
   * Sets some of a credit against something owed, both of which the caller may
   * read. They are of one customer and company (`receivables.other-account`)
   * and in one currency (`receivables.other-currency`).
   *
   * More than is left of either is refused (`receivables.over-allocated`), and
   * so is a day before that of either (`receivables.allocated-early`).
   */
  readonly create: (input: Allocation.CreateInput) => Changed;
  /**
   * Undoes one, so that the amount is owed again and the credit is there to
   * use. It is not undone on a day before its own
   * (`receivables.undone-early`), and an allocation that is undone stays so.
   */
  readonly undo: (
    id: Allocation.AllocationId,
    input?: Allocation.UndoInput,
    version?: number,
  ) => Changed;
  /** The one with this id. */
  readonly get: (
    id: Allocation.AllocationId,
  ) => Effect.Effect<
    Allocation.Allocation,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Allocation.AllocationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Allocation.Allocation>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
}

/**
 * The {@link Allocations} service.
 *
 * @example
 * ```ts
 * import { Array, Effect } from "effect";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
 * import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
 *
 * // Uses a customer's oldest credit for what they have owed the longest.
 * export const useCredit = Effect.fnUntraced(function* (customerId: Party.PartyId) {
 *   const receivables = yield* Receivables.Receivables;
 *   const oldest = Effect.fnUntraced(function* (kind: "owed" | "credit") {
 *     const eq = { customerId, kind, status: "open" } as const;
 *     const { items } = yield* receivables.find({ eq, sort: [{ field: "dueOn" }] });
 *     return yield* Effect.fromOption(Array.head(items));
 *   });
 *   const [owed, credit] = [yield* oldest("owed"), yield* oldest("credit")];
 *   return yield* Allocations.Allocations.use((allocations) =>
 *     allocations.create({ owedId: owed.id, creditId: credit.id }),
 *   );
 * });
 *
 * console.log(Allocations.actions.action("undo")); // "allocation:undo"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Allocations extends Context.Service<Allocations, Service>()(
  "@effect-biz/receivables/Allocations/Allocations",
) {}

/** What a provider writes of {@link Allocations}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeReceivable = authorizing(authorizer, Receivables.actions);
    return {
      create: Effect.fn("Allocations.create")(function* (raw) {
        const input = yield* validated(Allocation.CreateInput, raw);
        yield* authorize("create", "*");
        yield* authorizeReceivable("read", input.owedId);
        yield* authorizeReceivable("read", input.creditId);
        return yield* provider.create(input);
      }),
      undo: Effect.fn("Allocations.undo")(function* (id, raw = {}, version) {
        const input = yield* validated(Allocation.UndoInput, raw);
        yield* authorize("undo", id);
        return yield* provider.undo(id, input, version);
      }),
      get: Effect.fn("Allocations.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Allocations.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
