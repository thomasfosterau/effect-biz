/** What `DiscountRules` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audience from "@thomasfosterau/effect-biz/catalogue/Audience";
import * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as DiscountRuleEvent from "@thomasfosterau/effect-biz/catalogue/DiscountRuleEvent";
import * as Validity from "@thomasfosterau/effect-biz/catalogue/Validity";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  { repository: CatalogueStores.from("discountRules"), tools: lifecycleTools },
  { concurrency: 1 },
);

const given = Option.fromUndefinedOr;

const checked = (rule: DiscountRule.DiscountRule) =>
  Option.match(DiscountRule.problemOf(rule), {
    onNone: () => Effect.succeed(rule),
    onSome: ({ path, message }) => BizError.invalid([path], message),
  });

const serviceOf = ({
  repository,
  tools,
}: Effect.Success<typeof dependencies>): DiscountRules.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: DiscountRule.ENTITY,
    repository,
    events: DiscountRuleEvent,
    payload: ({ id, companyId }: DiscountRule.DiscountRule) => ({ discountRuleId: id, companyId }),
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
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
    update: Effect.fnUntraced(function* (id, { audience, ...input }, version) {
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

/** What `DiscountRules` calls. */
export const discountRules = Effect.map(dependencies, serviceOf);
