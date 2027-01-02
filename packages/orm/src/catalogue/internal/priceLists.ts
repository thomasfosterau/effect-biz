/** What `PriceLists` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audience from "@thomasfosterau/effect-biz/catalogue/Audience";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListEvent from "@thomasfosterau/effect-biz/catalogue/PriceListEvent";
import * as Validity from "@thomasfosterau/effect-biz/catalogue/Validity";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import {
  lifecycle,
  lifecycleTools,
  patched,
  everyPage,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import { Engine, violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  { repository: CatalogueStores.from("priceLists"), tools: lifecycleTools },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  tools,
}: Effect.Success<typeof dependencies>): PriceLists.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: PriceList.ENTITY,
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

    return Array.contains(Engine.withBases(siblings, base), list.id)
      ? yield* violation("price-list-cycle", "A price list cannot be based on itself")
      : list;
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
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
    update: Effect.fnUntraced(function* (id, { audience, ...input }, version) {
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

/** What `PriceLists` calls. */
export const priceLists = Effect.map(dependencies, serviceOf);
