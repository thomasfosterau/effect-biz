/** Sets one receivable against others, one after another. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import type * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import { Books } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** The receivable that is set against the others. */
type One = Pick<Receivable.Receivable, "id" | "kind">;

const allocating = Effect.fnUntraced(function* (
  books: Books.Books,
  { id: oneId, kind }: One,
  { receivableId, amount }: CustomerPayment.Part,
  today: CalendarDate.CalendarDate,
) {
  return yield* Effect.fromResult(
    Books.allocate(books, {
      id: yield* Id.generate(Allocation.AllocationId),
      owedId: kind === "owed" ? oneId : receivableId,
      creditId: kind === "credit" ? oneId : receivableId,
      amount: Option.fromUndefinedOr(amount),
      on: Option.none(),
      today,
      audit: yield* Audit.created,
    }),
  );
});

/**
 * Sets one against each part given, in order. It counts from `today`, unless
 * one of the two is of a later day.
 */
export const allocateParts = (
  books: Books.Books,
  one: One,
  parts: ReadonlyArray<CustomerPayment.Part>,
  today: CalendarDate.CalendarDate,
) =>
  Effect.reduce(
    parts,
    () => books,
    (current, part) => allocating(current, one, part, today),
  );

/**
 * Sets as much of one as there is against everything of the other kind in
 * some books, the earliest due first.
 */
export const allocateInTurn = (books: Books.Books, one: One, today: CalendarDate.CalendarDate) =>
  Effect.reduce(
    Books.inTurn(books, one.kind === "credit" ? "owed" : "credit"),
    () => books,
    (current, receivableId) =>
      Books.isLeft(current, one.id) && Books.isLeft(current, receivableId)
        ? allocating(current, one, { receivableId }, today)
        : Effect.succeed(current),
  );
