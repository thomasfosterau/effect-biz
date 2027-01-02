/** Writes what a command has done to receivables, and finds those that it touches. */

import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import { documents } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import { Books } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ReceivableStore } from "./stores.js";

/** What changes stored receivables, for the services and the subscribers alike. */
export const writing = Effect.map(
  Effect.all(
    {
      receivables: ReceivableStore,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
    },
    { concurrency: 1 },
  ),
  ({ receivables, recorder, companies }) => {
    const store = documents(Receivable.ENTITY, receivables, recorder);
    const paymentStore = documents(CustomerPayment.ENTITY, receivables.payments, recorder);
    const allocationStore = documents(Allocation.ENTITY, receivables.allocations, recorder);

    /** Writes each receivable and each allocation of some books once, and gives the allocations. */
    const write = Effect.fnUntraced(function* (books: Books.Books) {
      const writes = Books.writesOf(books);
      yield* Effect.forEach(
        writes.receivables,
        ({ stored, decided }) =>
          Option.match(stored, {
            onNone: () => store.insert(decided),
            onSome: (current) => store.save(current, decided),
          }),
        { concurrency: 1, discard: true },
      );
      return yield* Effect.forEach(
        writes.allocations,
        ({ stored, decided }) =>
          Option.match(stored, {
            onNone: () => allocationStore.insert(decided),
            onSome: (current) => allocationStore.save(current, decided),
          }),
        { concurrency: 1 },
      );
    });

    /** Takes back the receivables of a document, and undoes what was allocated of them. */
    const cancel = Effect.fnUntraced(function* (
      own: ReadonlyArray<Receivable.Receivable>,
      takenBack: Receivable.TakenBack,
    ) {
      const taken = yield* Effect.forEach(
        Array.filter(own, ({ status }) => status !== "cancelled"),
        (receivable) =>
          Effect.map(receivables.appliedOf(receivable), (applied) => ({ receivable, applied })),
        { concurrency: 1 },
      );
      const ids = Array.dedupe(
        Array.flatMap(taken, ({ applied }) =>
          Array.flatMap(applied, ({ owedId, creditId }) => [owedId, creditId]),
        ),
      );
      const others = yield* Effect.forEach(
        Array.filter(ids, (id) => !Array.some(own, (each) => each.id === id)),
        (id) => receivables.get(id),
        { concurrency: 1 },
      );
      return yield* write(
        Array.reduce(
          taken,
          Books.open(Array.appendAll(own, others)),
          (books, { receivable, applied }) => Books.cancel(books, receivable, applied, takenBack),
        ),
      );
    });

    return { receivables, companies, allocationStore, paymentStore, write, cancel };
  },
);
