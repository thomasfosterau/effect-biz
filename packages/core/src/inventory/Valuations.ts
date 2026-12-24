/**
 * The valuation service: what stock is worth, and what changes that without
 * the stock moving.
 *
 * Every move in or out of a company's warehouses is valued as it is posted,
 * by the method the company chose, in its base currency. The entries add up
 * to what the stock is worth, at any moment.
 *
 * | Method | What comes in is worth | What goes out is worth |
 * | --- | --- | --- |
 * | `fifo` | what it cost | what the oldest of it cost |
 * | `average` | what it cost | the average of what there is |
 * | `standard` | its standard cost; the rest is a variance | its standard cost |
 *
 * See {@link Valuations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as Product from "../catalogue/Product.js";
import * as Unit from "../catalogue/Unit.js";
import { unitsIn } from "../catalogue/internal/reads.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as ExchangeRate from "../ExchangeRate.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, documents, happened, validated } from "../internal/service.js";
import * as Money from "../Money.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Query from "../Query.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import { type Book, bookkeeping, rowsOf } from "./internal/books.js";
import * as Costing from "./internal/costing.js";
import { violation } from "./internal/service.js";
import * as Settings from "./Settings.js";
import * as StockCost from "./StockCost.js";
import type * as Stock from "./Stock.js";
import * as StockMove from "./StockMove.js";
import type * as StockRecord from "./StockRecord.js";
import type * as ValuationEntry from "./ValuationEntry.js";
import type * as ValuationEntryRepository from "./ValuationEntryRepository.js";
import * as ValuationEvent from "./ValuationEvent.js";

const verbs = ["read", "set-standard", "land", "revalue"] as const;

/** What a caller may do with what stock is worth. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockCost::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-valuation", Verb> = Authorization.catalogue({
  resource: "stock-valuation",
  entityType: StockCost.ENTITY,
  verbs,
});

/** The valuation service's shape. */
export interface Service {
  /**
   * Sets what one of a variant is to cost. Stock that is valued so is worth
   * that from now on, and an entry says what the difference was.
   */
  readonly setStandard: (
    input: StockCost.StandardInput,
  ) => Effect.Effect<StockCost.StockCost, Stock.ChangeError, Parties.CallContext>;
  /**
   * Shares a cost of getting goods here out among what came in with some
   * postings. What of the goods is still there is worth more for it, and the
   * rest is a variance, as is all of it at a standard cost.
   */
  readonly land: (
    input: StockCost.LandInput,
  ) => Effect.Effect<
    ReadonlyArray<ValuationEntry.ValuationEntry>,
    Stock.ChangeError,
    Parties.CallContext
  >;
  /**
   * Values a company's stock another way from now on, and keeps who did it,
   * when and why. Between `fifo` and `average` stock stays worth what it was;
   * going over to `standard` it is worth its standard cost, which every
   * variant that goes over needs first, and an entry says what the difference
   * was.
   *
   * The company's settings change first, then each variant by itself, which
   * is valued the old way until then. When that is interrupted, calling again
   * goes on with the rest. It gives how many went over.
   */
  readonly revalue: (
    input: StockCost.RevalueInput,
  ) => Effect.Effect<number, Stock.ChangeError, Parties.CallContext>;
  /** What a company's stock was worth at a moment, by adding up the entries. */
  readonly report: (
    input: StockCost.ReportInput,
  ) => Effect.Effect<StockCost.Report, Stock.FindError | BizError.NotFound, Parties.CallContext>;
  /** One page of the tenant's entries that match. */
  readonly entries: (
    query: ValuationEntryRepository.ValuationEntryQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<ValuationEntry.ValuationEntry>,
    Stock.FindError,
    Parties.CallContext
  >;
  /** One page of what the tenant's stock is worth now, by variant, with its layers. */
  readonly costs: (
    query: Query.Query<StockCost.StockCost>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockCost.StockCost>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Valuations} service.
 *
 * @example
 * ```ts
 * import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
 *
 * console.log(Valuations.actions.action("revalue")); // "stock-valuation:revalue"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Valuations extends Context.Service<Valuations, Service>()(
  "@effect-biz/inventory/Valuations/Valuations",
) {}

const dependencies = Effect.all(
  {
    books: bookkeeping,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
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
  Effect.map(book.costs.latest([cost]), (rows) => Option.getOrElse(Arr.head(rows), () => cost));

const serviceOf = ({ books, authorizer }: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const settingsStore = documents(Settings.ENTITY, books.settings, books.recorder);

  const settingsOf = (companyId: Tenancy.CompanyId) =>
    Effect.map(
      rowsOf((page) => books.settings.find({ eq: { companyId } }, page)),
      Arr.head,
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
    entries: Arr.NonEmptyReadonlyArray<ValuationEntry.ValuationEntry>,
  ) {
    const units = yield* unitsIn(books.units);
    const weights = yield* Effect.forEach(
      entries,
      Effect.fnUntraced(function* ({ variantId }) {
        const { variants } = yield* book.productOf(variantId);
        return yield* Effect.fromOption(
          Option.flatMap(
            Arr.findFirst(variants, ({ id }) => id === variantId),
            ({ weight }) => weight,
          ),
          () => violation("weight-unknown", "Nothing says what it weighs", { variantId }),
        );
      }),
      { concurrency: 1 },
    );
    const { unit } = Arr.headNonEmpty(weights);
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
    entries: Arr.NonEmptyReadonlyArray<ValuationEntry.ValuationEntry>,
    basis: StockCost.Basis,
  ): Effect.fn.Return<
    Arr.NonEmptyReadonlyArray<Share>,
    Effect.Error<ReturnType<typeof weighed>>,
    Effect.Services<ReturnType<typeof weighed>>
  > {
    if (basis !== "weight") {
      return Arr.map(entries, (entry) => ({
        entry,
        weight: basis === "quantity" ? entry.quantity : entry.total.amount,
      }));
    }
    const weights = yield* weighed(book, entries);
    return Arr.map(entries, (entry, index) => ({
      entry,
      weight: BigDecimal.multiply(entry.quantity, weights[index] ?? Decimal.zero),
    }));
  });

  return {
    setStandard: Effect.fn("Valuations.setStandard")(function* (raw) {
      const { companyId, variantId, cost } = yield* validated(StockCost.StandardInput, raw);
      yield* authorize("set-standard", "*");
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
    land: Effect.fn("Valuations.land")(function* (raw) {
      const input = yield* validated(StockCost.LandInput, raw);
      yield* authorize("land", "*");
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
          const arrived = yield* Arr.isReadonlyArrayNonEmpty(moves)
            ? rowsOf((page) =>
                books.entries.find(
                  { eq: { kind: "in" }, moveIds: Arr.map(moves, ({ id }) => id) },
                  page,
                ),
              )
            : Effect.succeed([]);
          if (!Arr.isReadonlyArrayNonEmpty(arrived)) {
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
              Arr.map(shares, ({ weight }) => weight),
              policy,
            ),
          );
          yield* book.takeCosts(Arr.dedupe(Arr.map(arrived, ({ variantId }) => variantId)));
          const postedAt = yield* DateTime.now;
          const entries = yield* Effect.forEach(
            Arr.zip(shares, parts),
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
    revalue: Effect.fn("Valuations.revalue")(function* (raw) {
      const { companyId, reason, ...input } = yield* validated(StockCost.RevalueInput, raw);
      yield* authorize("revalue", "*");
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
          if (Eq.equals(from.value, to)) return undefined;
          const book = yield* books.open(companyId);
          const costs = yield* costsOf(companyId);
          const products = yield* book.productsFor(Arr.map(costs, ({ variantId }) => variantId));
          const lacking = Arr.findFirst(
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
    report: Effect.fn("Valuations.report")(function* (raw) {
      const { companyId, variantIds, at: asked } = yield* validated(StockCost.ReportInput, raw);
      yield* authorize("read", "*");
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
      const byVariant = Arr.reduce(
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
      const lines = Arr.sort(
        Arr.map(Arr.fromIterable(HashMap.entries(byVariant)), ([variantId, held]) => ({
          variantId,
          ...held,
        })),
        O.mapInput(O.String, ({ variantId }: { readonly variantId: string }) => variantId),
      );
      return {
        at,
        currency: baseCurrency,
        lines,
        total: BigDecimal.sumAll(Arr.map(lines, ({ value }) => value)),
      };
    }),
    entries: Effect.fn("Valuations.entries")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* books.entries.find(query, request);
    }),
    costs: Effect.fn("Valuations.costs")(function* (query, request) {
      yield* authorize("read", "*");
      return yield* books.costs.find(query, request);
    }),
  };
};

/** The {@link Valuations} service's layer. */
export const layer: Layer.Layer<
  Valuations,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Valuations, Effect.map(dependencies, serviceOf));
