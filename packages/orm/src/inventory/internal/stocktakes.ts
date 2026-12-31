/** What `Stocktakes` does, over the stores. */

import { type Book, rowsOf } from "./books.js";
import { classify } from "./classifying.js";
import { correcting } from "./correcting.js";
import { placeIn } from "./filing.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import type * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StocktakeEvent from "@thomasfosterau/effect-biz/inventory/StocktakeEvent";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import { fieldsOf, happened, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";

const dependencies = Effect.all({ correcting, approving }, { concurrency: 1 });

/** Over how long what went out says which class a variant is of. */
const classDays = 365;

const isAt =
  (one: Pick<Stocktake.CountLine, "locationId" | "variantId" | "lotId">) =>
  (other: Pick<Stocktake.CountLine, "locationId" | "variantId" | "lotId">) =>
    one.locationId === other.locationId &&
    one.variantId === other.variantId &&
    Equal.equals(one.lotId, other.lotId);

const serviceOf = ({
  correcting: {
    books,
    stocktakes: repository,
    counting: { create, change },
    valueOfStocktake,
    isAbove,
    postStocktake,
  },
  approving: { ask, withdraw },
}: Effect.Success<typeof dependencies>): Stocktakes.Implementation => {
  /** Files a stocktake of some levels. */
  const open = (
    { warehouseId, isBlind = false }: Pick<Stocktake.OpenInput, "warehouseId" | "isBlind">,
    levelsOf: (
      book: Book,
    ) => Effect.Effect<
      ReadonlyArray<StockLevel.StockLevel>,
      Stock.ChangeError,
      Tenancy.TenantContext
    >,
  ) =>
    create(
      Effect.fnUntraced(function* (book, blank) {
        yield* book.warehouseOf(warehouseId);
        const levels = yield* levelsOf(book);
        yield* refuseIf(!Array.isReadonlyArrayNonEmpty(levels), () =>
          violation("nothing-to-count", "There is nothing there to count"),
        );
        yield* refuseIf(levels.length > StockRecord.maxLines, () =>
          violation("too-much-to-count", "Count it by location, or by category", {
            most: String(StockRecord.maxLines),
          }),
        );
        const lines = yield* Effect.forEach(
          levels,
          Effect.fnUntraced(function* ({ locationId, variantId, lotId, unit, onHand }) {
            return {
              id: yield* book.generate(StockRecord.LineId),
              locationId,
              variantId,
              lotId,
              unit,
              expected: Option.some(onHand),
              counted: Option.none(),
              mark: Option.none(),
            } satisfies Stocktake.CountLine;
          }),
          { concurrency: 1 },
        );
        const next = new Stocktake.Stocktake({
          ...blank,
          id: yield* book.generate(Stocktake.StocktakeId),
          warehouseId,
          status: "counting",
          isBlind,
          lines,
          value: Option.none(),
          submission: Option.none(),
          postingId: Option.none(),
        });

        return {
          next,
          events: [happened(StocktakeEvent.Opened, StocktakeEvent.payloadOf(next))],
        };
      }),
    );

  const heldIn = (warehouseId: Location.WarehouseId, companyId: Tenancy.CompanyId) =>
    rowsOf((page) => books.levels.find({ eq: { companyId, warehouseId, isEmpty: false } }, page));

  /** What is there of what a stocktake is to be of. */
  const levelsFor = (input: Stocktake.OpenInput) =>
    Effect.fnUntraced(function* (book: Book) {
      const { warehouseId, locationIds, categoryIds, variantIds } = input;
      const levels = yield* heldIn(warehouseId, book.company.id);
      const tree = Location.treeOf(
        yield* rowsOf((page) =>
          books.locations.find({ eq: { warehouseId }, archived: "include" }, page),
        ),
      );
      const places =
        locationIds === undefined
          ? undefined
          : Array.flatMap(locationIds, (id) => Location.within(tree, id));
      const narrowed = Array.filter(
        levels,
        ({ locationId, variantId }) =>
          (places === undefined || Array.contains(places, locationId)) &&
          (variantIds === undefined || Array.contains(variantIds, variantId)),
      );
      if (categoryIds === undefined) return narrowed;
      const products = yield* book.productsFor(Array.map(narrowed, ({ variantId }) => variantId));

      return Array.filter(narrowed, ({ variantId }) =>
        Option.exists(
          Option.flatMap(HashMap.get(products, variantId), ({ categoryId }) => categoryId),
          (id) => Array.contains(categoryIds, id),
        ),
      );
    });

  /** What is due to be counted again, what was counted longest ago first. */
  const dueIn = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    { warehouseId, every, limit = 50 }: Stocktake.CycleInput,
  ) {
    const now = yield* DateTime.now;
    const classes = HashMap.fromIterable(
      Array.map(
        yield* classify(books.entries, companyId, DateTime.subtract(now, { days: classDays })),
        (each) => [each.variantId, each.class] as const,
      ),
    );
    const counting = yield* rowsOf((page) =>
      repository.find(
        { eq: { companyId, warehouseId }, in: { status: ["counting", "submitted"] } },
        page,
      ),
    );

    const isOpen = (level: StockLevel.StockLevel) =>
      Array.some(counting, ({ lines }) => Array.some(lines, isAt(level)));
    const isDue = ({ variantId, countedAt }: StockLevel.StockLevel) => {
      const days = every[Option.getOrElse(HashMap.get(classes, variantId), () => "c" as const)];
      return (
        Option.isNone(countedAt) ||
        DateTime.isLessThanOrEqualTo(countedAt.value, DateTime.subtract(now, { days }))
      );
    };
    return Array.take(
      Array.sort(
        Array.filter(
          yield* heldIn(warehouseId, companyId),
          (level) => isDue(level) && !isOpen(level),
        ),
        O.combine(
          O.mapInput(
            Option.makeOrder(DateTime.Order),
            ({ countedAt }: StockLevel.StockLevel) => countedAt,
          ),
          O.mapInput(O.String, ({ id }: StockLevel.StockLevel) => id),
        ),
      ),
      limit,
    );
  });

  return {
    open: Effect.fnUntraced(function* (input) {
      return Stocktake.asCounted(yield* open(input, levelsFor(input)));
    }),
    openDue: Effect.fnUntraced(function* (input) {
      const due = yield* dueIn(yield* Tenancy.currentCompany, input);

      return Array.isReadonlyArrayNonEmpty(due)
        ? Option.some(Stocktake.asCounted(yield* open(input, () => Effect.succeed(due))))
        : Option.none();
    }),
    count: Effect.fnUntraced(function* (id, input, version) {
      const stored = yield* change(
        { id, version, command: "count" },
        ["counting"],
        Effect.fnUntraced(function* (book, stocktake) {
          const mark = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
          const lines = yield* Effect.reduce(
            input.lines,
            () => stocktake.lines,
            Effect.fnUntraced(function* (so, line, index) {
              const { locationId, variantId } = line;
              yield* book.checkPlace(placeIn(stocktake.warehouseId, locationId), false);
              const product = yield* book.productOf(variantId);
              const lot = yield* book.lotFor(line, product, index, true);
              const { amount, unit } = yield* book.inBase(product, line.quantity);

              const what = { locationId, variantId, lotId: Option.map(lot, (each) => each.id) };
              const counted = { counted: Option.some(amount), mark };
              return Array.some(so, isAt(what))
                ? Array.map(so, (each) => (isAt(what)(each) ? { ...each, ...counted } : each))
                : [
                    ...so,
                    {
                      ...what,
                      ...counted,
                      id: yield* book.generate(StockRecord.LineId),
                      unit,
                      expected: Option.some(Decimal.zero),
                    },
                  ];
            }),
          );

          const next = new Stocktake.Stocktake({ ...fieldsOf(stocktake), lines });
          return {
            next,
            events: [happened(StocktakeEvent.Updated, StocktakeEvent.payloadOf(next))],
          };
        }),
      );

      return Stocktake.asCounted(stored);
    }),
    submit: Effect.fnUntraced(function* (id, options = {}, version) {
      const { leaveUncounted = false, comment } = options;
      return yield* change(
        { id, version, command: "submit" },
        ["counting"],
        Effect.fnUntraced(function* (book, stocktake) {
          yield* refuseIf(
            !leaveUncounted && Array.some(stocktake.lines, ({ counted }) => Option.isNone(counted)),
            () => violation("not-counted", "Some of it is not counted yet", { stocktakeId: id }),
          );
          const value = yield* valueOfStocktake(book, stocktake);
          const valued = new Stocktake.Stocktake({
            ...fieldsOf(stocktake),
            value: Option.some(value),
          });
          const submission = isAbove(book, value)
            ? yield* ask(Stocktake.ENTITY, id, { amount: value }, comment)
            : Option.none();
          if (Option.isNone(submission)) return yield* postStocktake(book, valued);

          const next = new Stocktake.Stocktake({
            ...fieldsOf(valued),
            status: "submitted",
            submission,
          });
          return {
            next,
            events: [happened(StocktakeEvent.Submitted, StocktakeEvent.payloadOf(next))],
          };
        }),
        { isForced: true },
      );
    }),
    cancel: Effect.fnUntraced(function* (id, version) {
      return yield* change(
        { id, version, command: "cancel" },
        ["counting", "submitted"],
        Effect.fnUntraced(function* (_book, stocktake) {
          yield* withdraw(stocktake.submission);

          const next = new Stocktake.Stocktake({
            ...fieldsOf(stocktake),
            status: "cancelled",
            submission: Option.none(),
          });
          return {
            next,
            events: [happened(StocktakeEvent.Cancelled, StocktakeEvent.payloadOf(next))],
          };
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return Stocktake.asCounted(yield* repository.get(id));
    }),
    find: Effect.fnUntraced(function* (query, request) {
      const { items, ...page } = yield* repository.find(query, request);

      return { ...page, items: Array.map(items, Stocktake.asCounted) };
    }),
  };
};

/** What `Stocktakes` calls. */
export const stocktakes = Effect.map(dependencies, serviceOf);
