/** Uses a credit for what is owed, one receivable after another. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import { Books } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * Sets as much of a credit as there is against everything owed in some books,
 * the earliest due first. `today` counts unless one of the two is of a later
 * day.
 */
export const allocateInTurn = Effect.fnUntraced(function* (
  all: Books.Books,
  creditId: Receivable.ReceivableId,
  today: CalendarDate.CalendarDate,
) {
  const audit = yield* Audit.created;
  return yield* Effect.reduce(
    Books.owedIn(all),
    () => all,
    Effect.fnUntraced(function* (books, owedId) {
      if (!Books.isLeft(books, creditId) || !Books.isLeft(books, owedId)) return books;
      const id = yield* Id.generate(Allocation.AllocationId);
      return yield* Effect.fromResult(
        Books.allocate(books, {
          id,
          owedId,
          creditId,
          amount: Option.none(),
          on: Option.none(),
          today,
          audit,
        }),
      );
    }),
  );
});
