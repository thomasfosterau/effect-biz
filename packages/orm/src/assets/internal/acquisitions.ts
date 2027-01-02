/** What `Acquisitions` does, over the stores and inventory's service. */

import type * as Acquisitions from "@thomasfosterau/effect-biz/assets/Acquisitions";
import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as Withdrawals from "@thomasfosterau/effect-biz/inventory/Withdrawals";
import { happened, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { asSystem } from "../../internal/asSystem.js";
import { keeping } from "./keeping.js";
import { capitalising } from "./lookUp.js";

const dependencies = Effect.all(
  { tools: keeping(), withdrawals: Withdrawals.Withdrawals },
  { concurrency: 1 },
);

/** What `Acquisitions` calls. */
export const acquisitions = Effect.map(
  dependencies,
  ({
    tools: { repository, companies, unitOfWork, hold, generate, enter, add },
    withdrawals,
  }): Acquisitions.Implementation => ({
    capitalise: Effect.fnUntraced(function* ({ goods, ...input }) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Asset.AssetId);
      const receiptLineId = goods.kind === "receipt" ? Option.some(goods.lineId) : Option.none();
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          // Of two for one line at once, the later runs again and finds the asset of the first.
          yield* hold(companyId);
          const { items: made } = yield* repository
            .find(
              {
                eq: { companyId },
                receiptLineIds: Option.toArray(receiptLineId),
                archived: "include",
              },
              { limit: 1 },
            )
            .pipe(Effect.catchTag("ValidationError", Effect.die));
          const [before] = made;
          if (Option.isSome(receiptLineId) && before !== undefined) return before;

          const company = yield* companies.get(companyId);
          const withdrawn = yield* withdrawals
            .withdraw({ source: { kind: StockMove.CAPITALISED, id }, goods })
            .pipe(asSystem(capitalising.name, "Withdrawals"));
          const { cost, on, postingId, serialNumber, receivedOn } = withdrawn;
          yield* refuseIf(
            Option.exists(serialNumber, (code) => (input.serialNumber ?? code) !== code),
            () => BizError.invalid(["serialNumber"], "The goods have another"),
          );
          const entered = yield* enter(id, company, {
            acquiredOn: Option.getOrElse(receivedOn, () => on),
            ...Option.match(serialNumber, {
              onNone: () => ({}),
              onSome: (code) => ({ serialNumber: code }),
            }),
            ...input,
            cost,
          });

          return yield* add(
            { ...entered, receiptLineId, postingId: Option.some(postingId) },
            ({ category, acquiredOn }) => [
              happened(AssetEvent.Capitalised, {
                assetId: id,
                category,
                cost,
                on,
                acquiredOn,
                postingId,
                receiptLineId,
              }),
            ],
          );
        }),
      );
    }),
  }),
);
