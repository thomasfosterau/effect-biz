/**
 * The processes of a tenant, to read: which run, what each waits for, and what
 * it did. Nothing here changes one, as only its manager
 * (`./ProcessManager`) does.
 *
 * See {@link Processes} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as Process from "./Process.js";

/** The actions this service authorises, on `WorkflowProcess::"<id>"` or `WorkflowProcess::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"workflow-process", "read" | "list"> =
  Authorization.catalogue({
    resource: "workflow-process",
    entityType: Process.ENTITY,
    verbs: ["read", "list"],
  });

/** The process service's shape. */
export interface Service {
  /** One process of the tenant's, with its history. */
  readonly get: (
    id: Process.ProcessId,
  ) => Effect.Effect<
    Process.Process,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    ApprovalPolicies.CallContext
  >;
  /** One page of the tenant's processes that match, of every company's. */
  readonly find: (
    query: Process.ProcessQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Process.Process>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    ApprovalPolicies.CallContext
  >;
}

/**
 * The process service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
 *
 * // Those that could not undo what they did: somebody has to look at each.
 * const stuck = Processes.Processes.use((processes) =>
 *   processes.find({ eq: { status: "failed" }, sort: [{ field: "startedAt" }] }),
 * );
 * console.log(Effect.isEffect(stuck)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Processes extends Context.Service<Processes, Service>()(
  "@effect-biz/workflow/Processes",
) {}

/** What a provider writes of {@link Processes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("Processes.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Processes.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
