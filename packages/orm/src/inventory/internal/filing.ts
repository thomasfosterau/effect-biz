/** Creates and changes the module's documents, each in a book's unit of work. */

import { type Book, bookkeeping, type CommitOptions } from "./books.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import { documents, expecting, type Decided } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";

/** What every document of the module has. */
export interface Filed<S extends string> extends Audit.Audited {
  readonly companyId: Tenancy.CompanyId;
  readonly status: S;
}

/** What a new document is made with. */
export interface Blank {
  readonly companyId: Tenancy.CompanyId;
  readonly number: NumberSequence.DocumentNumber;
  readonly audit: Audit.AuditFields;
}

/** What creates and changes documents. */
export const filing = Effect.map(
  Effect.all(
    { books: bookkeeping, numbers: Effect.service(NumberSequence.NumberSequences) },
    { concurrency: 1 },
  ),
  ({ books, numbers }) => ({
    books,
    /** What files the documents of one kind. */
    of: <A extends Filed<S>, K extends A["id"] & string, S extends string>(
      entity: string,
      documentType: NumberSequence.DocumentType,
      repository: Pick<Repository.Port<A, K>, "get" | "insert" | "update">,
    ) => {
      const store = documents<A, K>(entity, repository, books.recorder);
      return {
        store,
        /** Files a new document of the current company. */
        create: <E, R>(
          make: (book: Book, blank: Blank) => Effect.Effect<Decided<A>, E, R>,
          options?: CommitOptions,
        ) =>
          Effect.flatMap(Tenancy.currentCompany, (companyId) =>
            UnitOfWork.within(
              books.unitOfWork,
              Effect.gen(function* () {
                const book = yield* books.open(companyId);
                const number = yield* numbers.next(companyId, documentType);
                const blank = { companyId, number, audit: yield* Audit.created };
                const stored = yield* store.insert(yield* make(book, blank));
                yield* book.commit(options);

                return stored;
              }),
            ),
          ),
        /** Changes a document that is in one of some states. */
        change: <E, R>(
          {
            id,
            version,
            command,
          }: { id: K; version: Parameters<typeof store.load>[1]; command: string },
          allowed: ReadonlyArray<S>,
          decide: (book: Book, current: A) => Effect.Effect<Decided<A>, E, R>,
          options?: CommitOptions,
        ) =>
          UnitOfWork.within(
            books.unitOfWork,
            Effect.gen(function* () {
              const current = yield* store.load(id, version);
              yield* expecting(entity, { id, status: current.status }, allowed, command);
              return yield* Effect.gen(function* () {
                const book = yield* books.open(current.companyId);
                const stored = yield* store.save(current, yield* decide(book, current));
                yield* book.commit(options);

                return stored;
              }).pipe(Tenancy.withCompany(current.companyId));
            }),
          ),
      };
    },
  }),
);

/** A place in a warehouse. */
export const placeIn = (
  warehouseId: Location.WarehouseId,
  locationId: Location.LocationId,
): StockRecord.Inside => ({ _tag: "Location", warehouseId, locationId });

/** A place outside every warehouse. */
export const placeOutside = (outside: StockRecord.Outside): StockRecord.Place => ({
  _tag: "Outside",
  outside,
});
