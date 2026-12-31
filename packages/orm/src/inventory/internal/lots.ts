/** What `Lots` does, over the stores. */

import { bookkeeping, rowsOf } from "./books.js";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as LotEvent from "@thomasfosterau/effect-biz/inventory/LotEvent";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import { documents, happened, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    books: bookkeeping,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
  },
  { concurrency: 1 },
);

const isOutside = (place: StockMove.StockMove["from"]) => !StockRecord.isLocation(place);

const sourcesOf = (moves: ReadonlyArray<StockMove.StockMove>) =>
  Array.dedupe(
    Array.flatMap(moves, ({ source }) => Option.toArray(Option.map(source, ({ id }) => id))),
  );

const serviceOf = ({
  books,
  unitOfWork,
}: Effect.Success<typeof dependencies>): Lots.Implementation => {
  const store = documents(Lot.ENTITY, books.lots, books.recorder);

  /** The moves that cross the edge of the warehouses, the way that is traced. */
  const crossing = (direction: Lots.Direction, lotIds: ReadonlyArray<Lot.LotId>) =>
    Effect.map(
      rowsOf((page) => books.moves.find({ lotIds, sort: [{ field: "id" }] }, page)),
      Array.filter(({ from, to }) => isOutside(direction === "backward" ? from : to)),
    );

  /** Those lots, and what they were made of or was made of them, however far. */
  const follow = (
    direction: Lots.Direction,
    lotIds: ReadonlyArray<Lot.LotId>,
    seen: ReadonlyArray<Lot.LotId>,
  ): Effect.Effect<
    {
      readonly lotIds: ReadonlyArray<Lot.LotId>;
      readonly moves: ReadonlyArray<StockMove.StockMove>;
    },
    BizError.Unavailable,
    Tenancy.TenantContext
  > =>
    Effect.gen(function* () {
      const moves = yield* crossing(direction, lotIds);
      const [here, there] =
        direction === "backward"
          ? (["production-output", "production-consume"] as const)
          : (["production-consume", "production-output"] as const);
      const sources = sourcesOf(Array.filter(moves, ({ kind }) => kind === here));
      const known = Array.dedupe([...seen, ...lotIds]);
      if (!Array.isReadonlyArrayNonEmpty(sources)) return { lotIds: known, moves };
      const related = yield* rowsOf((page) =>
        books.moves.find({ eq: { kind: there }, sourceIds: sources }, page),
      );
      const next = Array.filter(
        Array.dedupe(Array.flatMap(related, ({ lotId }) => Option.toArray(lotId))),
        (id) => !Array.contains(known, id),
      );
      if (!Array.isReadonlyArrayNonEmpty(next)) return { lotIds: known, moves };
      const rest = yield* follow(direction, next, known);

      return { lotIds: rest.lotIds, moves: [...moves, ...rest.moves] };
    });

  return {
    register: Effect.fnUntraced(function* ({ variantId, ...named }) {
      const companyId = yield* Tenancy.currentCompany;
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const { tracking } = yield* book.productOf(variantId);
          if (tracking.mode === "none") {
            return yield* violation("not-tracked", "Its stock is not told apart by lot", {
              variantId,
            });
          }
          const there = yield* rowsOf((page) =>
            books.lots.find({ eq: { companyId, variantId, code: named.code } }, page),
          );
          if (Array.isReadonlyArrayNonEmpty(there)) {
            return yield* new BizError.AlreadyExists({ entity: Lot.ENTITY, key: named.code });
          }
          return yield* book.register(variantId, tracking, named, []);
        }),
        (_book, lot) => Effect.succeed(lot),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const lot = yield* store.load(id, version);
          const next = new Lot.Lot(patched(lot, input));
          return yield* store.save(lot, {
            next,
            events: [happened(LotEvent.Updated, LotEvent.payloadOf(next))],
          });
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* books.lots.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* books.lots.find(query, request);
    }),
    trace: Effect.fnUntraced(function* (id, direction) {
      yield* books.lots.get(id);
      const { lotIds, moves } = yield* follow(direction, [id], []);

      return { lots: yield* books.lots.getMany(lotIds), moves };
    }),
  };
};

/** What `Lots` calls. */
export const lots = Effect.map(dependencies, serviceOf);
