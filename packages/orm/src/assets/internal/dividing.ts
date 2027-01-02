/** Makes several assets of one, and one of several, so that what they cost stays what it was. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import type * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { happened, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { checkAmount, given, type Keeping, stillHad, violation, withFields } from "./keeping.js";

/** What an event says an asset is worth to the books. */
const valuedOf = (asset: Asset.Asset) => ({
  ...AssetEvent.payloadOf(asset),
  category: asset.category,
  cost: asset.cost,
});

/** What is left of a cost once some of it is taken. */
const lessOf = (whole: Option.Option<Money.Money>, taken: Option.Option<Money.Money>) =>
  Option.zipWith(whole, taken, (all, { amount }) =>
    Money.make(BigDecimal.subtract(all.amount, amount), all.currency),
  );

/** What some costs come to, when all of them are known or none is. */
const sumOf = (costs: ReadonlyArray<Option.Option<Money.Money>>) => {
  const known = Array.getSomes(costs);
  return !Array.isReadonlyArrayNonEmpty(known)
    ? Effect.succeedNone
    : Effect.as(
        refuseIf(known.length < costs.length, () =>
          BizError.invalid(["from"], "What one of the assets cost is not known"),
        ),
        Option.map(Array.head(known), ({ currency }) =>
          Money.make(BigDecimal.sumAll(Array.map(known, ({ amount }) => amount)), currency),
        ),
      );
};

/** Refuses a day before an asset was where it is, or was the company's. */
const checkSince = ({ number, placedOn, acquiredOn }: Asset.Asset, on: string) =>
  refuseIf(on < placedOn || Option.exists(acquiredOn, (day) => on < day), () =>
    BizError.invalid(["on"], `The company got or moved asset ${number} since`),
  );

/** The commands of `Assets` that divide costs. */
export const dividing = ({
  repository,
  store,
  generate,
  dayOf,
  partsOf,
  holding,
  add,
  changeTo,
}: Keeping): Pick<Assets.Implementation, "split" | "merge"> => {
  /** An asset, and all that it is part of at any depth. */
  const ancestry = (
    asset: Asset.Asset,
  ): Effect.Effect<ReadonlyArray<Asset.AssetId>, BizError.Unavailable, Tenancy.TenantContext> =>
    Effect.flatMap(repository.getMany(Option.toArray(asset.parentId)), (found) =>
      Option.match(Array.head(found), {
        onNone: () => Effect.succeed([asset.id]),
        onSome: (parent) => Effect.map(ancestry(parent), Array.prepend(asset.id)),
      }),
    );

  return {
    split: Effect.fnUntraced(function* (id, input, version) {
      const partId = yield* generate(Asset.AssetId);
      return yield* holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "split");
          const on = yield* dayOf(company, "on", input.on);
          yield* checkSince(current, on);
          const cost = given(input.cost);
          yield* checkAmount(company, "cost", cost);
          yield* refuseIf(Option.isSome(cost) !== Option.isSome(current.cost), () =>
            BizError.invalid(
              ["cost"],
              Option.isSome(cost)
                ? "What the asset cost is not known"
                : "Say how much of the cost it takes",
            ),
          );
          const rest = lessOf(current.cost, cost);
          yield* refuseIf(Option.exists(rest, Money.isNegative), () =>
            BizError.invalid(["cost"], "The asset did not cost as much"),
          );
          const category = input.category ?? current.category;
          yield* changeTo(
            current,
            withFields(current, { cost: rest }),
            happened(AssetEvent.Split, {
              ...valuedOf(withFields(current, { cost: rest })),
              on,
              part: { assetId: partId, category, cost },
            }),
          );

          return yield* add({
            id: partId,
            companyId: company.id,
            ...(input.number !== undefined && { number: input.number }),
            category,
            description: input.description,
            make: given(input.make),
            model: given(input.model),
            serialNumber: given(input.serialNumber),
            parentId: input.as === "separate" ? current.parentId : Option.some(id),
            acquiredOn: current.acquiredOn,
            cost,
            warrantyEndsOn: current.warrantyEndsOn,
            insuredUntil: current.insuredUntil,
            status: current.status,
            place: current.place,
            custodianId: current.custodianId,
            departmentId: current.departmentId,
            placedOn: on,
            receiptLineId: Option.none(),
            postingId: Option.none(),
            splitFromId: Option.some(id),
          });
        }),
      );
    }),
    merge: (id, input, version) =>
      holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "merge");
          const on = yield* dayOf(company, "on", input.on);
          const ids = Array.dedupe(input.from);
          const above = yield* ancestry(current);
          yield* refuseIf(
            Array.some(ids, (each) => Array.contains(above, each)),
            () => violation("parent-cycle", "An asset is not merged into itself, or a part of it"),
          );
          const merging = yield* repository.getMany(ids);
          yield* refuseIf(
            merging.length < ids.length ||
              Array.some(merging, ({ companyId }) => companyId !== company.id),
            () => BizError.invalid(["from"], "Not assets that the company has"),
          );
          yield* Effect.forEach(
            [current, ...merging],
            (each) => Effect.andThen(stillHad(each, "merge"), checkSince(each, on)),
            { concurrency: 1, discard: true },
          );
          const cost = yield* sumOf(Array.map([current, ...merging], (each) => each.cost));

          // What was part of them is part of the one now, but for those that go too.
          const parts = Array.filter(yield* partsOf(ids), (part) => !Array.contains(ids, part.id));
          yield* Effect.forEach(
            parts,
            (part) =>
              changeTo(
                part,
                withFields(part, { parentId: Option.some(id) }),
                happened(AssetEvent.Updated, {
                  ...AssetEvent.payloadOf(part),
                  changed: ["parentId"],
                }),
              ),
            { concurrency: 1, discard: true },
          );
          yield* Effect.forEach(
            merging,
            (each) =>
              store.save(each, {
                next: withFields(each, {
                  status: "merged",
                  cost: Option.map(each.cost, ({ currency }) => Money.zero(currency)),
                  parentId: Option.none(),
                  merged: Option.some({ intoId: id, on }),
                }),
                events: [],
              }),
            { concurrency: 1, discard: true },
          );
          const next = withFields(current, { cost });

          return yield* changeTo(
            current,
            next,
            happened(AssetEvent.Merged, {
              ...valuedOf(next),
              on,
              from: Array.map(merging, valuedOf),
            }),
          );
        }),
      ),
  };
};
