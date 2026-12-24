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

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { productsOf } from "../catalogue/internal/reads.js";
import * as ProductRepository from "../catalogue/ProductRepository.js";
import * as HashMap from "effect/HashMap";
import * as Decimal from "../Decimal.js";
import { validated } from "../internal/service.js";
import { type Crud, crud, patched, toolkit } from "../catalogue/internal/service.js";
import { refuseIf } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import { replenishing } from "./internal/replenishing.js";
import { violation } from "./internal/service.js";
import * as ReplenishmentEvent from "./ReplenishmentEvent.js";
import * as ReplenishmentRule from "./ReplenishmentRule.js";
import * as ReplenishmentRuleRepository from "./ReplenishmentRuleRepository.js";
import type * as Stock from "./Stock.js";
import * as WarehouseRepository from "./WarehouseRepository.js";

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

const dependencies = Effect.all(
  {
    repository: Effect.service(ReplenishmentRuleRepository.ReplenishmentRuleRepository),
    warehouses: Effect.service(WarehouseRepository.WarehouseRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    looking: replenishing,
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  warehouses,
  products,
  looking,
  tools,
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: ReplenishmentRule.ENTITY,
    actions,
    repository,
    events: ReplenishmentEvent,
    payload: ReplenishmentEvent.payloadOf,
  });

  return {
    ...common,
    create: Effect.fn("ReplenishmentRules.create")(function* (raw) {
      const { safetyStock, seasons, route, ...input } = yield* validated(
        ReplenishmentRule.CreateInput,
        raw,
      );
      yield* authorize("create", "*");
      const id = yield* generate(ReplenishmentRule.RuleId);
      const { warehouseId, variantId } = input;
      return yield* transact(
        Effect.gen(function* () {
          const { companyId } = yield* warehouses.get(warehouseId);
          const product = yield* Effect.fromOption(
            HashMap.get(yield* productsOf(products, [variantId]), variantId),
            () => violation("unknown-variant", "There is no such variant", { variantId }),
          );
          yield* refuseIf(product.kind !== "stocked", () =>
            violation("not-stocked", "It is not kept in stock", { variantId }),
          );
          const { items } = yield* repository
            .find({ eq: { warehouseId, variantId }, archived: "include" }, { limit: 1 })
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          yield* refuseIf(
            Arr.isReadonlyArrayNonEmpty(items),
            () =>
              new BizError.AlreadyExists({
                entity: ReplenishmentRule.ENTITY,
                key: [warehouseId, variantId].join("/"),
              }),
          );
          return yield* insert(
            new ReplenishmentRule.ReplenishmentRule({
              ...input,
              id,
              companyId,
              unit: product.baseUnit,
              safetyStock: safetyStock ?? Decimal.zero,
              seasons: seasons ?? [],
              route: route ?? "buy",
              signal: Option.none(),
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: Effect.fn("ReplenishmentRules.update")(function* (id, raw, version) {
      const input = yield* validated(ReplenishmentRule.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, Option.fromUndefinedOr(version), (rule) =>
        Effect.succeed(new ReplenishmentRule.ReplenishmentRule(patched(rule, input))),
      );
    }),
    evaluate: Effect.fn("ReplenishmentRules.evaluate")(function* (raw = {}) {
      const { warehouseId, variantIds } = yield* validated(ReplenishmentRule.EvaluateInput, raw);
      yield* authorize("update", "*");
      return yield* looking.evaluate({
        companyId: yield* Tenancy.currentCompany,
        ...(warehouseId !== undefined && { warehouseIds: [warehouseId] }),
        ...(variantIds !== undefined && { variantIds }),
      });
    }),
  };
};

/** The {@link ReplenishmentRules} service's layer. */
export const layer: Layer.Layer<
  ReplenishmentRules,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(ReplenishmentRules, Effect.map(dependencies, serviceOf));
