/**
 * The discount rule service: what comes off a company's prices, when, and for whom.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./DiscountRuleEvent`) in
 * one unit of work.
 *
 * See {@link DiscountRules} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Tenancy from "../Tenancy.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DiscountRule from "./DiscountRule.js";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";

/** The actions this service authorises, on `DiscountRule::"<id>"` or `DiscountRule::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"discount-rule", Verb> = Authorization.catalogue({
  resource: "discount-rule",
  entityType: DiscountRule.ENTITY,
  verbs,
});

/** The discount rule service's shape: `find({ eq: { companyId } })` for a company's. */
export interface Service extends Crud<DiscountRule.DiscountRule, DiscountRule.DiscountRuleId> {
  /** Creates a rule for the current company. One that makes no sense (`DiscountRule.problemOf`) is refused. */
  readonly create: (
    input: DiscountRule.CreateInput,
  ) => Effect.Effect<
    DiscountRule.DiscountRule,
    Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes the rule. */
  readonly update: (
    id: DiscountRule.DiscountRuleId,
    input: DiscountRule.UpdateInput,
    version?: number,
  ) => Effect.Effect<DiscountRule.DiscountRule, Parties.CommandError, Parties.CallContext>;
}

/**
 * The {@link DiscountRules} service.
 *
 * @example
 * ```ts
 * import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
 *
 * console.log(DiscountRules.actions.action("create")); // "discount-rule:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DiscountRules extends Context.Service<DiscountRules, Service>()(
  "@effect-biz/catalogue/DiscountRules/DiscountRules",
) {}

/** What a provider writes of {@link DiscountRules}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("DiscountRules", authorize, provider),
      create: Effect.fn("DiscountRules.create")(function* (raw) {
        const input = yield* validated(DiscountRule.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("DiscountRules.update")(function* (id, raw, version) {
        const input = yield* validated(DiscountRule.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
