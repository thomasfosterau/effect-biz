/** What `Allocations` does, over its tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { expecting, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import type * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import { Books } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { writing } from "./writing.js";

const given = Option.fromUndefinedOr;

const dependencies = Effect.all(
  { writing, unitOfWork: UnitOfWork.UnitOfWork, ids: Id.IdGenerator },
  { concurrency: 1 },
);

const serviceOf = ({
  writing: { receivables, companies, allocationStore, write },
  unitOfWork,
  ids,
}: Effect.Success<typeof dependencies>): Allocations.Implementation => {
  /** Writes the one allocation of some books, for the company whose it is. */
  const writeOne = (books: Books.Books, { companyId }: Receivable.Receivable) =>
    write(books).pipe(
      Effect.flatMap((written) => Effect.orDie(Effect.fromOption(Array.head(written)))),
      Tenancy.withCompany(companyId),
    );

  return {
    get: receivables.allocations.get,
    find: receivables.allocations.find,
    create: Effect.fnUntraced(function* ({ owedId, creditId, amount, on }) {
      const id = yield* Effect.provideService(
        Id.generate(Allocation.AllocationId),
        Id.IdGenerator,
        ids,
      );
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const owed = yield* receivables.get(owedId);
          const credit = yield* receivables.get(creditId);
          const today = yield* todayAt(yield* companies.get(owed.companyId));
          const books = yield* Effect.fromResult(
            Books.allocate(Books.open([owed, credit]), {
              id,
              owedId,
              creditId,
              amount: given(amount),
              on: given(on),
              today,
              audit: yield* Audit.created,
            }),
          );
          return yield* writeOne(books, owed);
        }),
      );
    }),
    undo: Effect.fnUntraced(function* (id, { on: day } = {}, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const allocation = yield* allocationStore.load(id, version);
          yield* expecting(Allocation.ENTITY, allocation, ["applied"], "undo");
          const owed = yield* receivables.get(allocation.owedId);
          const credit = yield* receivables.get(allocation.creditId);
          const today = yield* todayAt(yield* companies.get(owed.companyId));
          const on = yield* Effect.fromResult(Books.undoneOn(allocation, given(day), today));
          const undone = { ...(yield* Audit.stamp), on };
          return yield* writeOne(Books.undo(Books.open([owed, credit]), allocation, undone), owed);
        }),
      );
    }),
  };
};

/** What `Allocations` calls. */
export const allocations = Effect.map(dependencies, serviceOf);
