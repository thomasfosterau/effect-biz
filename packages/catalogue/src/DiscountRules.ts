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

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audience from "./Audience.js";
import * as DiscountRule from "./DiscountRule.js";
import * as DiscountRuleEvent from "./DiscountRuleEvent.js";
import * as DiscountRuleRepository from "./DiscountRuleRepository.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import * as Validity from "./Validity.js";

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

const dependencies = Effect.all(
  { repository: Effect.service(DiscountRuleRepository.DiscountRuleRepository), tools: toolkit },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const checked = (rule: DiscountRule.DiscountRule) =>
  Option.match(DiscountRule.problemOf(rule), {
    onNone: () => Effect.succeed(rule),
    onSome: ({ path, message }) => BizError.invalid([path], message),
  });

const serviceOf = ({ repository, tools }: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: DiscountRule.ENTITY,
    actions,
    repository,
    events: DiscountRuleEvent,
    payload: ({ id, companyId }: DiscountRule.DiscountRule) => ({ discountRuleId: id, companyId }),
  });

  return {
    ...common,
    create: Effect.fn("DiscountRules.create")(function* (raw) {
      const input = yield* validated(DiscountRule.CreateInput, raw);
      yield* authorize("create", "*");
      const rule = yield* checked(
        new DiscountRule.DiscountRule({
          id: yield* generate(DiscountRule.DiscountRuleId),
          companyId: yield* Tenancy.currentCompany,
          name: input.name,
          level: input.level,
          effect: input.effect,
          targets: input.targets ?? {},
          audience: Audience.make(input.audience),
          validity: input.validity ?? Validity.always,
          minimumQuantity: given(input.minimumQuantity),
          minimumAmount: given(input.minimumAmount),
          cap: given(input.cap),
          isStackable: input.isStackable ?? false,
          priority: input.priority ?? 0,
          audit: yield* Audit.created,
        }),
      );
      return yield* transact(insert(rule));
    }),
    update: Effect.fn("DiscountRules.update")(function* (id, raw, version) {
      const { audience, ...input } = yield* validated(DiscountRule.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, given(version), (current) =>
        checked(
          new DiscountRule.DiscountRule(
            patched(current, {
              ...input,
              audience: audience === undefined ? current.audience : Audience.make(audience),
            }),
          ),
        ),
      );
    }),
  };
};

/**
 * The {@link DiscountRules} service.
 *
 * @example
 * ```ts
 * import * as DiscountRules from "@thomasfosterau/effect-biz-catalogue/DiscountRules";
 *
 * console.log(DiscountRules.actions.action("create")); // "discount-rule:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DiscountRules extends Context.Service<DiscountRules, Service>()(
  "@effect-biz-catalogue/DiscountRules/DiscountRules",
) {}

/** The {@link DiscountRules} service's layer. */
export const layer: Layer.Layer<
  DiscountRules,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(DiscountRules, Effect.map(dependencies, serviceOf));
