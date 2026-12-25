/**
 * The replenishment rule service: says when a warehouse is to have more of
 * something, and looks whether it is so.
 *
 * `InventorySubscriber.evaluateRules` looks each time stock changes. A host
 * also runs {@link Service.evaluate} on a schedule, since a season can begin
 * with nothing moving.
 *
 * See {@link ReplenishmentRules} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { type Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";
import type * as Stock from "./Stock.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "list", "create", "update", "archive", "restore"] as const;

/** What a caller may do with rules. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `ReplenishmentRule::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"replenishment-rule", Verb> = Authorization.catalogue(
  {
    resource: "replenishment-rule",
    entityType: ReplenishmentRule.ENTITY,
    verbs,
  },
);

/** What a command on a rule gives. */
type Changed = Effect.Effect<
  ReplenishmentRule.ReplenishmentRule,
  Stock.ChangeError | BizError.AlreadyExists,
  Parties.CallContext
>;

/** The replenishment rule service's shape. */
export interface Service extends Crud<
  ReplenishmentRule.ReplenishmentRule,
  ReplenishmentRule.RuleId
> {
  /** Creates a rule. A second for the same variant in the same warehouse is `AlreadyExists`. */
  readonly create: (input: ReplenishmentRule.CreateInput) => Changed;
  /** Changes a rule. */
  readonly update: (
    id: ReplenishmentRule.RuleId,
    input: ReplenishmentRule.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Looks whether the current company has enough by its rules: it opens the
   * signals of those that find too little, closes those of the others, and
   * gives the rules whose signal is open. It takes `replenishment-rule:update`
   * on every rule.
   */
  readonly evaluate: (
    input?: ReplenishmentRule.EvaluateInput,
  ) => Effect.Effect<
    ReadonlyArray<ReplenishmentRule.ReplenishmentRule>,
    Stock.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link ReplenishmentRules} service.
 *
 * @example
 * ```ts
 * import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
 *
 * console.log(ReplenishmentRules.actions.action("create")); // "replenishment-rule:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ReplenishmentRules extends Context.Service<ReplenishmentRules, Service>()(
  "@effect-biz/inventory/ReplenishmentRules/ReplenishmentRules",
) {}

/** What a provider writes of {@link ReplenishmentRules}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("ReplenishmentRules.create")(function* (raw) {
        const input = yield* validated(ReplenishmentRule.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("ReplenishmentRules.update")(function* (id, raw, version) {
        const input = yield* validated(ReplenishmentRule.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      evaluate: Effect.fn("ReplenishmentRules.evaluate")(function* (raw = {}) {
        const input = yield* validated(ReplenishmentRule.EvaluateInput, raw);
        yield* authorize("update", "*");
        return yield* provider.evaluate(input);
      }),
      get: Effect.fn("ReplenishmentRules.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("ReplenishmentRules.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      archive: Effect.fn("ReplenishmentRules.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("ReplenishmentRules.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
