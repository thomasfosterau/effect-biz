/** What `Valuations` does, over the stores. */

import { type Book, bookkeeping, rowsOf } from "./books.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import { unitsIn } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import { Costing, violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as StockCost from "@thomasfosterau/effect-biz/inventory/StockCost";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import type * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import type * as ValuationEntry from "@thomasfosterau/effect-biz/inventory/ValuationEntry";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { documents, fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";

const dependencies = Effect.all(
  {
    books: bookkeeping,
  },
  { concurrency: 1 },
);

/** Something that came in, which a landed cost is shared out to. */
interface Share {
  readonly entry: ValuationEntry.ValuationEntry;
  readonly weight: BigDecimal.BigDecimal;
}

/** What stock is worth, once written. */
const readCost = (book: Book, cost: StockCost.StockCost) =>
  Effect.map(book.costs.latest([cost]), (rows) => Option.getOrElse(Array.head(rows), () => cost));

const serviceOf = ({ books }: Effect.Success<typeof dependencies>): Valuations.Implementation => {
  const settingsStore = documents(Settings.ENTITY, books.settings, books.recorder);

  const settingsOf = (companyId: Tenancy.CompanyId) =>
    Effect.map(
      rowsOf((page) => books.settings.find({ eq: { companyId } }, page)),
      Array.head,
    );

  /** Every variant of a company's that was ever valued. */
  const costsOf = (companyId: Tenancy.CompanyId) =>
    rowsOf((page) => books.costs.find({ eq: { companyId } }, page));

  /** Changes what stock of a variant is worth, with an entry when it is another amount. */
  const revalued = Effect.fnUntraced(function* (
    book: Book,
    cost: StockCost.StockCost,
    { state, change }: Costing.Revalued,
    source: Option.Option<StockRecord.Source> = Option.none(),
  ) {
    const next = new StockCost.StockCost({ ...fieldsOf(cost), ...state });
    yield* book.costs.put(next);
    if (!BigDecimal.isZero(change)) {
      const product = yield* book.productOf(cost.variantId);
      const entry = yield* book.enter(next, product, yield* DateTime.now, {
        kind: "revaluation",
        moveId: Option.none(),
        moveKind: Option.none(),
        source,
        quantity: Decimal.zero,
        total: change,
      });
      yield* book.announce(entry.id, source, [entry]);
    }

    return next;
  });

  /** What the base unit of what came in weighs, in one unit for all of it. */
  const weighed = Effect.fnUntraced(function* (
    book: Book,
    entries: Array.NonEmptyReadonlyArray<ValuationEntry.ValuationEntry>,
  ) {
    const units = yield* unitsIn(books.units);
    const weights = yield* Effect.forEach(
      entries,
      Effect.fnUntraced(function* ({ variantId }) {
        const { variants } = yield* book.productOf(variantId);
        return yield* Effect.fromOption(
          Option.flatMap(
            Array.findFirst(variants, ({ id }) => id === variantId),
            ({ weight }) => weight,
          ),
          () => violation("weight-unknown", "Nothing says what it weighs", { variantId }),
        );
      }),
      { concurrency: 1 },
    );
    const { unit } = Array.headNonEmpty(weights);
    return yield* Effect.forEach(
      weights,
      (weight) =>
        Effect.map(
          Effect.fromResult(Unit.convert(units, weight, unit, { rounding: "half-even" })),
          ({ amount }) => amount,
        ),
      { concurrency: 1 },
    );
  });

  /** What each thing that came in has of all there is to share out by. */
  const sharesOf = Effect.fnUntraced(function* (
    book: Book,
    entries: Array.NonEmptyReadonlyArray<ValuationEntry.ValuationEntry>,
    basis: StockCost.Basis,
  ): Effect.fn.Return<
    Array.NonEmptyReadonlyArray<Share>,
    Effect.Error<ReturnType<typeof weighed>>,
    Effect.Services<ReturnType<typeof weighed>>
  > {
    if (basis !== "weight") {
      return Array.map(entries, (entry) => ({
        entry,
        weight: basis === "quantity" ? entry.quantity : entry.total.amount,
      }));
    }
    const weights = yield* weighed(book, entries);

    return Array.map(entries, (entry, index) => ({
      entry,
      weight: BigDecimal.multiply(entry.quantity, weights[index] ?? Decimal.zero),
    }));
  });

  return {
    setStandard: Effect.fnUntraced(function* ({ companyId, variantId, cost }) {
      return yield* books.change(
        companyId,
        Effect.fnUntraced(function* (book) {
          const { baseCurrency } = book.company;
          if (cost.currency !== baseCurrency) {
            return yield* violation(
              "not-base-currency",
              "A standard cost is in the company's base currency",
              { baseCurrency },
            );
          }
          const product = yield* book.productOf(variantId);
          yield* book.takeCosts([variantId]);
          const current = yield* book.costFor(product, variantId);
          return yield* revalued(
            book,
            current,
            Costing.setStandard(current, cost.amount, book.round),
          );
        }),
        readCost,
      );
    }),
    land: Effect.fnUntraced(function* (input) {
      const source = Option.fromUndefinedOr(input.source);
      return yield* books.change(
        input.companyId,
        Effect.fnUntraced(function* (book) {
          const { baseCurrency, rounding } = book.company;
          const moves = yield* rowsOf((page) =>
            books.moves.find(
              { eq: { companyId: input.companyId }, in: { postingId: input.postingIds } },
              page,
            ),
          );
          const arrived = yield* Array.isReadonlyArrayNonEmpty(moves)
            ? rowsOf((page) =>
                books.entries.find(
                  { eq: { kind: "in" }, moveIds: Array.map(moves, ({ id }) => id) },
                  page,
                ),
              )
            : Effect.succeed([]);
          if (!Array.isReadonlyArrayNonEmpty(arrived)) {
            return yield* violation("nothing-arrived", "Nothing came in with those postings");
          }
          const rate = yield* books.rates.rate({
            from: input.cost.currency,
            to: baseCurrency,
            on: book.today,
          });
          const policy = new Rounding.RoundingPolicy({
            mode: rounding.mode,
            scale: Currency.minorUnits(baseCurrency),
          });
          const total = yield* Effect.fromResult(ExchangeRate.convert(input.cost, rate, policy));
          const shares = yield* sharesOf(book, arrived, input.basis);
          const parts = yield* Effect.fromResult(
            Money.allocate(
              total,
              Array.map(shares, ({ weight }) => weight),
              policy,
            ),
          );
          yield* book.takeCosts(Array.dedupe(Array.map(arrived, ({ variantId }) => variantId)));
          const postedAt = yield* DateTime.now;
          const entries = yield* Effect.forEach(
            Array.zip(shares, parts),
            Effect.fnUntraced(function* ([{ entry }, part]) {
              const product = yield* book.productOf(entry.variantId);
              const cost = yield* book.costFor(product, entry.variantId);
              const landed = Costing.land(cost, entry, part.amount, book.round);
              const next = new StockCost.StockCost({ ...fieldsOf(cost), ...landed.state });
              yield* book.costs.put(next);
              return yield* book.enter(next, product, postedAt, {
                kind: "landed",
                moveId: entry.moveId,
                moveKind: entry.moveKind,
                source,
                quantity: Decimal.zero,
                total: landed.value,
                variance: landed.variance,
              });
            }),
            { concurrency: 1 },
          );
          yield* book.announce(yield* book.generate(StockMove.PostingId), source, entries);

          return entries;
        }),
        (_book, entries) => Effect.succeed(entries),
      );
    }),
    revalue: Effect.fnUntraced(function* ({ companyId, reason, ...input }) {
      const to: Settings.Valuation = { method: input.method, categories: input.categories ?? {} };
      const methodOf = ({ categoryId }: Product.Product) =>
        Option.getOrElse(
          Settings.methodFor({ valuation: Option.some(to) }, categoryId),
          () => to.method,
        );
      yield* UnitOfWork.within(
        books.unitOfWork,
        Effect.gen(function* () {
          const settings = yield* settingsOf(companyId);
          const from = Option.flatMap(settings, ({ valuation }) => valuation);
          if (Option.isNone(settings) || Option.isNone(from)) {
            return yield* violation(
              "valuation-method-unset",
              "The company has not chosen how its stock is valued: its settings do that",
              { companyId },
            );
          }
          if (Equal.equals(from.value, to)) return undefined;
          const book = yield* books.open(companyId);
          const costs = yield* costsOf(companyId);
          const products = yield* book.productsFor(Array.map(costs, ({ variantId }) => variantId));
          const lacking = Array.findFirst(
            costs,
            ({ variantId, standard }) =>
              Option.isNone(standard) &&
              Option.exists(
                HashMap.get(products, variantId),
                (product) => methodOf(product) === "standard",
              ),
          );
          if (Option.isSome(lacking)) {
            return yield* violation(
              "standard-cost-unset",
              "It has no standard cost to go over to",
              {
                variantId: lacking.value.variantId,
              },
            );
          }
          const current = settings.value;
          yield* settingsStore.save(current, {
            next: new Settings.Settings({
              ...fieldsOf(current),
              valuation: Option.some(to),
              revaluations: [
                ...current.revaluations,
                { ...(yield* Audit.stamp), reason, from: from.value, to },
              ],
            }),
            events: [happened(ValuationEvent.MethodChanged, { companyId, from, to })],
          });

          return undefined;
        }),
      ).pipe(Tenancy.withCompany(companyId));
      const changed = yield* Effect.forEach(
        yield* costsOf(companyId),
        ({ variantId }) =>
          books.change(
            companyId,
            Effect.fnUntraced(function* (book) {
              const product = yield* book.productOf(variantId);
              yield* book.takeCosts([variantId]);
              const cost = yield* book.costFor(product, variantId);
              const method = methodOf(product);
              if (cost.method === method) return 0;
              yield* revalued(
                book,
                cost,
                yield* Effect.fromResult(Costing.revalue(cost, method, book.round)),
              );

              return 1;
            }),
            (_book, count) => Effect.succeed(count),
          ),
        { concurrency: 1 },
      );

      return changed.filter((count) => count > 0).length;
    }),
    report: Effect.fnUntraced(function* ({ companyId, variantIds, at: asked }) {
      const { baseCurrency } = yield* books.companies.get(companyId);
      const at = asked ?? (yield* DateTime.now);
      const entries = yield* rowsOf((page) =>
        books.entries.find(
          {
            eq: { companyId },
            range: { postedAt: { lte: at } },
            ...(variantIds !== undefined && { in: { variantId: variantIds } }),
          },
          page,
        ),
      );

      const byVariant = Array.reduce(
        entries,
        HashMap.empty<
          Product.VariantId,
          { readonly quantity: BigDecimal.BigDecimal; readonly value: BigDecimal.BigDecimal }
        >(),
        (all, { variantId, quantity, total }) =>
          HashMap.modifyAt(all, variantId, (before) => {
            const so = Option.getOrElse(before, () => ({
              quantity: Decimal.zero,
              value: Decimal.zero,
            }));
            return Option.some({
              quantity: BigDecimal.sum(so.quantity, quantity),
              value: BigDecimal.sum(so.value, total.amount),
            });
          }),
      );
      const lines = Array.sort(
        Array.map(Array.fromIterable(HashMap.entries(byVariant)), ([variantId, held]) => ({
          variantId,
          ...held,
        })),
        O.mapInput(O.String, ({ variantId }: { readonly variantId: string }) => variantId),
      );
      return {
        at,
        currency: baseCurrency,
        lines,
        total: BigDecimal.sumAll(Array.map(lines, ({ value }) => value)),
      };
    }),
    entries: Effect.fnUntraced(function* (query, request) {
      return yield* books.entries.find(query, request);
    }),
    costs: Effect.fnUntraced(function* (query, request) {
      return yield* books.costs.find(query, request);
    }),
  };
};

/** What `Valuations` calls. */
export const valuations = Effect.map(dependencies, serviceOf);
