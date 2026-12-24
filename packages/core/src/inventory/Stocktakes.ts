/**
 * The stocktake service: counts what a warehouse has, all of it at once or
 * some of it now and then, and puts right what is not as expected.
 *
 * See {@link Stocktakes} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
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
import * as Decimal from "../Decimal.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, happened, refuseIf, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import { approving } from "../workflow/internal/asking.js";
import { type Book, rowsOf } from "./internal/books.js";
import { classify } from "./internal/classifying.js";
import { correcting } from "./internal/correcting.js";
import { placeIn } from "./internal/filing.js";
import { violation } from "./internal/service.js";
import * as Location from "./Location.js";
import type * as Stock from "./Stock.js";
import type * as StockLevel from "./StockLevel.js";
import * as StockRecord from "./StockRecord.js";
import * as Stocktake from "./Stocktake.js";
import * as StocktakeEvent from "./StocktakeEvent.js";

const verbs = ["read", "open", "count", "submit", "cancel"] as const;

/** What a caller may do with stocktakes. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Stocktake::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stocktake", Verb> = Authorization.catalogue({
  resource: "stocktake",
  entityType: Stocktake.ENTITY,
  verbs,
});

/** What a command on a stocktake gives. */
type Changed<R = never> = Effect.Effect<
  Stocktake.Stocktake,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The stocktake service's shape. */
export interface Service {
  /** Opens a stocktake of the current company's, of what is there now of what it names. */
  readonly open: (input: Stocktake.OpenInput) => Changed<Tenancy.CompanyContext>;
  /**
   * Opens a stocktake of what has not been counted for as long as its class
   * allows, what was counted longest ago first; `None` when nothing is due. A
   * host runs it on a schedule. What another stocktake has open is left to it.
   */
  readonly openDue: (
    input: Stocktake.CycleInput,
  ) => Effect.Effect<
    Option.Option<Stocktake.Stocktake>,
    Stock.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Says how much there was. The last count of a line is the one that holds. */
  readonly count: (
    id: Stocktake.StocktakeId,
    input: Stocktake.CountInput,
    version?: number,
  ) => Changed;
  /**
   * Posts the differences, or asks for approval when they are worth more than
   * the company's settings say. Lines that nobody counted are refused, unless
   * they are to be left as they are.
   */
  readonly submit: (
    id: Stocktake.StocktakeId,
    options?: { readonly leaveUncounted?: boolean; readonly comment?: string },
    version?: number,
  ) => Changed;
  /** Cancels a stocktake that is not posted, and takes back its request for approval. */
  readonly cancel: (id: Stocktake.StocktakeId, version?: number) => Changed;
  /** The stocktake with this id; without what is expected, while it is counted blind. */
  readonly get: (
    id: Stocktake.StocktakeId,
  ) => Effect.Effect<
    Stocktake.Stocktake,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match; without what is expected, of those counted blind. */
  readonly find: (
    query: Query.Query<Stocktake.Stocktake>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Stocktake.Stocktake>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Stocktakes} service.
 *
 * @example
 * ```ts
 * import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
 *
 * console.log(Stocktakes.actions.action("count")); // "stocktake:count"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Stocktakes extends Context.Service<Stocktakes, Service>()(
  "@effect-biz/inventory/Stocktakes/Stocktakes",
) {}

const dependencies = Effect.all(
  { correcting, approving, authorizer: Effect.service(Auth.Authorizer.Authorizer) },
  { concurrency: 1 },
);

/** Over how long what went out says which class a variant is of. */
const classDays = 365;

const isAt =
  (one: Pick<Stocktake.CountLine, "locationId" | "variantId" | "lotId">) =>
  (other: Pick<Stocktake.CountLine, "locationId" | "variantId" | "lotId">) =>
    one.locationId === other.locationId &&
    one.variantId === other.variantId &&
    Eq.equals(one.lotId, other.lotId);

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
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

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
        yield* refuseIf(!Arr.isReadonlyArrayNonEmpty(levels), () =>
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
          : Arr.flatMap(locationIds, (id) => Location.within(tree, id));
      const narrowed = Arr.filter(
        levels,
        ({ locationId, variantId }) =>
          (places === undefined || Arr.contains(places, locationId)) &&
          (variantIds === undefined || Arr.contains(variantIds, variantId)),
      );
      if (categoryIds === undefined) return narrowed;
      const products = yield* book.productsFor(Arr.map(narrowed, ({ variantId }) => variantId));
      return Arr.filter(narrowed, ({ variantId }) =>
        Option.exists(
          Option.flatMap(HashMap.get(products, variantId), ({ categoryId }) => categoryId),
          (id) => Arr.contains(categoryIds, id),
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
      Arr.map(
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
      Arr.some(counting, ({ lines }) => Arr.some(lines, isAt(level)));
    const isDue = ({ variantId, countedAt }: StockLevel.StockLevel) => {
      const days = every[Option.getOrElse(HashMap.get(classes, variantId), () => "c" as const)];
      return (
        Option.isNone(countedAt) ||
        DateTime.isLessThanOrEqualTo(countedAt.value, DateTime.subtract(now, { days }))
      );
    };
    return Arr.take(
      Arr.sort(
        Arr.filter(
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
    open: Effect.fn("Stocktakes.open")(function* (raw) {
      const input = yield* validated(Stocktake.OpenInput, raw);
      yield* authorize("open", "*");
      return Stocktake.asCounted(yield* open(input, levelsFor(input)));
    }),
    openDue: Effect.fn("Stocktakes.openDue")(function* (raw) {
      const input = yield* validated(Stocktake.CycleInput, raw);
      yield* authorize("open", "*");
      const due = yield* dueIn(yield* Tenancy.currentCompany, input);
      return Arr.isReadonlyArrayNonEmpty(due)
        ? Option.some(Stocktake.asCounted(yield* open(input, () => Effect.succeed(due))))
        : Option.none();
    }),
    count: Effect.fn("Stocktakes.count")(function* (id, raw, version) {
      const input = yield* validated(Stocktake.CountInput, raw);
      yield* authorize("count", id);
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
              return Arr.some(so, isAt(what))
                ? Arr.map(so, (each) => (isAt(what)(each) ? { ...each, ...counted } : each))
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
    submit: Effect.fn("Stocktakes.submit")(function* (id, options = {}, version) {
      const { leaveUncounted = false, comment } = options;
      yield* authorize("submit", id);
      return yield* change(
        { id, version, command: "submit" },
        ["counting"],
        Effect.fnUntraced(function* (book, stocktake) {
          yield* refuseIf(
            !leaveUncounted && Arr.some(stocktake.lines, ({ counted }) => Option.isNone(counted)),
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
    cancel: Effect.fn("Stocktakes.cancel")(function* (id, version) {
      yield* authorize("cancel", id);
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
    get: Effect.fn("Stocktakes.get")(function* (id) {
      yield* authorize("read", id);
      return Stocktake.asCounted(yield* repository.get(id));
    }),
    find: Effect.fn("Stocktakes.find")(function* (query, request) {
      yield* authorize("read", "*");
      const { items, ...page } = yield* repository.find(query, request);
      return { ...page, items: Arr.map(items, Stocktake.asCounted) };
    }),
  };
};

/** The {@link Stocktakes} service's layer. */
export const layer: Layer.Layer<
  Stocktakes,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Stocktakes, Effect.map(dependencies, serviceOf));
