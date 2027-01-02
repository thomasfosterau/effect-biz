/** What `PayableRecorder` does, over the tables of payables. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import type * as PayableRecorder from "@thomasfosterau/effect-biz/payables/PayableRecorder";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import { Rules } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import { todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { partiesAs } from "../../party/internal/reading.js";
import { payablesLookUp } from "./lookUp.js";
import { changing } from "./payables.js";

const dependencies = Effect.all(
  { changing, parties: partiesAs(payablesLookUp) },
  { concurrency: 1 },
);

const serviceOf = ({
  changing: { payables, companies, unitOfWork, record, cancel },
  parties,
}: Effect.Success<typeof dependencies>): PayableRecorder.Implementation => {
  /** What the current company's document owes. */
  const ofDocument = Effect.fnUntraced(function* (document: EntityRef.EntityRef) {
    const companyId = yield* Tenancy.currentCompany;
    const found = yield* payables.ofDocument(document);

    return Array.every(found, (each) => each.companyId === companyId)
      ? found
      : yield* new BizError.BusinessRuleViolation({
          code: "payables.other-company",
          reason: "Another company owes what the document is for",
          details: Option.none(),
        });
  });

  return {
    record: ({
      instalments,
      base,
      number,
      reference = number,
      kind = "owed",
      accountCategory,
      ...input
    }) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const before = yield* ofDocument(input);
          if (Array.isReadonlyArrayNonEmpty(before)) return before;
          const company = yield* companies.get(yield* Tenancy.currentCompany);
          yield* Effect.fromResult(
            Rules.checkOwed(
              Array.map(instalments, ({ amount }) => amount),
              base,
              company.baseCurrency,
            ),
          );
          // A party that was merged is now the one that took its place.
          const { id: payeeId } = yield* parties.get(input.payeeId);

          return yield* record(
            {
              ...input,
              companyId: company.id,
              payeeId,
              kind,
              number,
              reference,
              accountCategory: Option.fromUndefinedOr(accountCategory),
            },
            Array.map(instalments, (each, index) => ({ ...each, instalment: index + 1 })),
            base,
          );
        }),
      ),
    cancel: ({ on: day, ...document }) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const before = yield* ofDocument(document);
          if (!Array.isReadonlyArrayNonEmpty(before)) {
            return yield* new BizError.NotFound({
              entity: Payable.ENTITY,
              id: `${document.entityKind}/${document.entityId}`,
            });
          }
          const company = yield* companies.get(yield* Tenancy.currentCompany);

          return yield* cancel(before, day ?? (yield* todayAt(company)));
        }),
      ),
  };
};

/** What `PayableRecorder` calls. */
export const payableRecorder = Effect.map(dependencies, serviceOf);
