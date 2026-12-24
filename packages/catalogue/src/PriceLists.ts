/**
 * The price list service: a company's lists of prices, whom each is for, and what it is
 * based on.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./PriceListEvent`) in
 * one unit of work.
 *
 * See {@link PriceLists} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audience from "./Audience.js";
import { withBases } from "./internal/pricing.js";
import { violation } from "./internal/products.js";
import {
  type Crud,
  crud,
  everyPage,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import * as PriceList from "./PriceList.js";
import * as PriceListEvent from "./PriceListEvent.js";
import * as PriceListRepository from "./PriceListRepository.js";
import * as Validity from "./Validity.js";

/** The actions this service authorises, on `PriceList::"<id>"` or `PriceList::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"price-list", Verb> = Authorization.catalogue({
  resource: "price-list",
  entityType: PriceList.ENTITY,
  verbs,
});

/** What creating or changing one fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The price list service's shape: `find({ eq: { companyId } })` for a company's. */
export interface Service extends Crud<PriceList.PriceList, PriceList.PriceListId> {
  /**
   * Creates a price list for the current company. The list it is based on is
   * one of the company's in the same currency, and alike in including tax or
   * not: `catalogue.base-differs` otherwise.
   */
  readonly create: (
    input: PriceList.CreateInput,
  ) => Effect.Effect<
    PriceList.PriceList,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes the price list. Basing it on itself, however far off, is `catalogue.price-list-cycle`. */
  readonly update: (
    id: PriceList.PriceListId,
    input: PriceList.UpdateInput,
    version?: number,
  ) => Effect.Effect<PriceList.PriceList, ChangeError, Parties.CallContext>;
}

const dependencies = Effect.all(
  { repository: Effect.service(PriceListRepository.PriceListRepository), tools: toolkit },
  { concurrency: 1 },
);

const serviceOf = ({ repository, tools }: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: PriceList.ENTITY,
    actions,
    repository,
    events: PriceListEvent,
    payload: ({ id, companyId }: PriceList.PriceList) => ({ priceListId: id, companyId }),
  });

  /** Refuses a base that is not like the list, or that is based on it. */
  const checked = Effect.fnUntraced(function* (list: PriceList.PriceList) {
    if (Option.isNone(list.base)) return list;
    const base = yield* repository.get(list.base.value.priceListId);
    if (
      base.companyId !== list.companyId ||
      base.currency !== list.currency ||
      base.isTaxInclusive !== list.isTaxInclusive
    ) {
      return yield* violation(
        "base-differs",
        "A price list is based on one of the same company and currency, alike in including tax",
        { priceListId: base.id },
      );
    }
    const siblings = yield* everyPage((request) =>
      repository.find({ eq: { companyId: list.companyId }, archived: "include" }, request),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));
    return Arr.contains(withBases(siblings, base), list.id)
      ? yield* violation("price-list-cycle", "A price list cannot be based on itself")
      : list;
  });

  return {
    ...common,
    create: Effect.fn("PriceLists.create")(function* (raw) {
      const input = yield* validated(PriceList.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* generate(PriceList.PriceListId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* transact(
        Effect.gen(function* () {
          const list = new PriceList.PriceList({
            id,
            companyId,
            name: input.name,
            currency: input.currency,
            isTaxInclusive: input.isTaxInclusive,
            validity: input.validity ?? Validity.always,
            audience: Audience.make(input.audience),
            priority: input.priority ?? 0,
            base: Option.fromUndefinedOr(input.base),
            audit: yield* Audit.created,
          });
          return yield* insert(yield* checked(list));
        }),
      );
    }),
    update: Effect.fn("PriceLists.update")(function* (id, raw, version) {
      const { audience, ...input } = yield* validated(PriceList.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, Option.fromUndefinedOr(version), (current) =>
        checked(
          new PriceList.PriceList(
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
 * The {@link PriceLists} service.
 *
 * @example
 * ```ts
 * import * as PriceLists from "@thomasfosterau/effect-biz-catalogue/PriceLists";
 *
 * console.log(PriceLists.actions.action("create")); // "price-list:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PriceLists extends Context.Service<PriceLists, Service>()(
  "@effect-biz-catalogue/PriceLists/PriceLists",
) {}

/** The {@link PriceLists} service's layer. */
export const layer: Layer.Layer<
  PriceLists,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(PriceLists, Effect.map(dependencies, serviceOf));
