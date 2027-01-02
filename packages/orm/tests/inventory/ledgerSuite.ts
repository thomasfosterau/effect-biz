import { expect } from "vite-plus/test";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import type * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import { between } from "../../../../tests/properties.ts";
import {
  configure,
  inside,
  issue,
  levelsOf,
  money,
  need,
  newProduct,
  newShelf,
  newWarehouse,
  outside,
  post,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  type What,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const Deed = Schema.Literals([
  "receipt",
  "issue",
  "transfer",
  "scrap",
  "request",
  "release",
  "reverse",
]);

const steps = Arbitrary.array(
  Arbitrary.all({
    does: Arbitrary.schema(Deed),
    amount: between(1, 9),
    which: between(0, 2),
  }),
  { minLength: 5, maxLength: 12 },
);

interface Step {
  readonly does: typeof Deed.Type;
  readonly amount: number;
  readonly which: number;
}

/** Does one thing to the stock of a variant; what is refused leaves no trace. */
const act = Effect.fnUntraced(function* (
  { does, amount, which }: Step,
  sydney: Warehouse.Warehouse,
  perth: Warehouse.Warehouse,
  mug: What,
  posted: ReadonlyArray<StockMove.PostingId>,
) {
  const one = (type: StockMove.PostInput["kind"], from: StockRecord.Place, to: StockRecord.Place) =>
    Effect.map(
      post(type, [
        {
          variantId: mug.variantId,
          quantity: quantity(String(amount)),
          from,
          to,
          ...(type === "receipt" && { unitCost: money(`${which + 1}.35`) }),
        },
      ]),
      ({ id }) => [id],
    );
  const stock = yield* Stock.Stock;
  const reservations = yield* Reservations.Reservations;
  const documentId = `D${which}`;
  const nothing: ReadonlyArray<StockMove.PostingId> = [];
  return yield* Match.value(does).pipe(
    Match.when("receipt", () => one("receipt", outside("supplier"), inside(sydney))),
    Match.when("issue", () => one("issue", inside(sydney), outside("customer"))),
    Match.when("transfer", () => one("transfer", inside(sydney), inside(perth))),
    Match.when("scrap", () => one("scrap", inside(perth), outside("adjustment"))),
    Match.when("request", () => Effect.as(need(sydney, mug, documentId, String(amount)), nothing)),
    Match.when("release", () =>
      Effect.as(
        reservations.release({ companyId: sydney.companyId, demand: "sales-order", documentId }),
        nothing,
      ),
    ),
    Match.when("reverse", () =>
      Option.match(Array.get(posted, which), {
        onNone: () => Effect.succeed(nothing),
        onSome: (postingId) => Effect.map(stock.reverse({ postingId }), ({ id }) => [id]),
      }),
    ),
    Match.exhaustive,
  );
});

/** After whatever a case posts, by the test's clock or the machine's. */
const later = DateTime.makeUnsafe("9000-01-01T00:00:00Z");

/** What there is by the levels and by the ledger, and by what is valued and set aside. */
const reckon = Effect.fnUntraced(function* ({ variantId }: What) {
  const stock = yield* Stock.Stock;
  const valuations = yield* Valuations.Valuations;
  const reservations = yield* Reservations.Reservations;
  const companyId = yield* Tenancy.currentCompany;
  const text = (each: { readonly locationId: string; readonly onHand: BigDecimal.BigDecimal }) =>
    `${each.locationId} ${BigDecimal.format(each.onHand)}`;
  const { items: levels } = yield* stock.levels({ eq: { variantId } });
  const held = yield* stock.asOf({ companyId, variantIds: [variantId], at: later });
  const { lines } = yield* valuations.report({
    companyId,
    variantIds: [variantId],
    at: later,
  });
  const { items: costs } = yield* valuations.costs({ eq: { variantId } });
  const { items: promised } = yield* reservations.find({ eq: { variantId } });

  const total = (amounts: ReadonlyArray<BigDecimal.BigDecimal>) =>
    BigDecimal.format(BigDecimal.sumAll(amounts));
  return {
    levels: Array.sort(
      Array.map(
        Array.filter(levels, ({ onHand }) => !BigDecimal.isZero(onHand)),
        text,
      ),
      O.String,
    ),
    ledger: Array.sort(Array.map(held, text), O.String),
    onHand: total(Array.map(levels, ({ onHand }) => onHand)),
    valued: total(Array.map(lines, ({ quantity: valued }) => valued)),
    worth: total(Array.map(lines, ({ value }) => value)),
    layers: total(Array.flatMap(costs, ({ layers }) => Array.map(layers, ({ value }) => value))),
    reserved: total(Array.map(levels, ({ reserved }) => reserved)),
    promised: total(
      Array.flatMap(promised, ({ allocations }) => Array.map(allocations, (each) => each.quantity)),
    ),
    isOver: Array.some(levels, (level) => BigDecimal.isNegative(StockLevel.availableOf(level))),
  };
});

const agrees = (found: Effect.Success<ReturnType<typeof reckon>>) =>
  Array.join(found.levels, ", ") === Array.join(found.ledger, ", ") &&
  found.onHand === found.valued &&
  found.worth === found.layers &&
  found.reserved === found.promised &&
  !found.isOver;

/** The most at once: a store in memory takes one at a time. */
const atOnce = <E>({ name }: Storage<E>) => (name === "in memory" ? 1 : 8);

/** Asks again when others were always first, as a caller may. */
const insisting = <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E, R>) =>
  Effect.retry(self, { while: ({ _tag }) => _tag === "ConcurrencyConflict", times: 20 });

export const ledgerSuite = <E>(storage: Storage<E>): void =>
  suite("The ledger", storage, (test) => {
    test("whatever is done, the levels, the costs and the reservations are what it comes to", () =>
      Effect.gen(function* () {
        yield* configure();
        const sydney = yield* newWarehouse("SYD");
        const perth = yield* newWarehouse("PER");
        const failure = yield* Arbitrary.checkEffect(
          steps,
          Effect.fnUntraced(function* (does) {
            const mug = yield* newProduct("Mug");
            yield* Effect.reduce(
              does,
              (): ReadonlyArray<StockMove.PostingId> => [],
              (posted, step) =>
                act(step, sydney, perth, mug, posted).pipe(
                  Effect.catchTag("BusinessRuleViolation", () => Effect.succeed([])),
                  Effect.map(Array.prependAll(posted)),
                ),
            );

            return agrees(yield* reckon(mug));
          }),
          { runs: 20, seed: 42 },
        );
        expect(Option.fromNullishOr(Arbitrary.formatCheckFailure(failure))).toEqual(Option.none());
      }));

    test("issues at once never take more than there is, and lose nothing", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10");
        const outcomes = yield* Effect.all(
          Array.makeBy(8, () => refusalOf(insisting(issue(sydney, mug, "3")))),
          { concurrency: atOnce(storage) },
          // One that loses waits before it tries again.
        ).pipe(TestClock.withLive);
        expect(Array.filter(outcomes, (each) => each === "Accepted")).toHaveLength(3);
        expect(yield* levelsOf(mug)).toEqual(["1 (0)"]);
        expect(agrees(yield* reckon(mug))).toBe(true);
      }));

    test("requests at once are never promised the same stock", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "10");
        yield* Effect.all(
          Array.makeBy(6, (index) => insisting(need(sydney, mug, `D${index}`, "3"))),
          { concurrency: atOnce(storage) },
        ).pipe(TestClock.withLive);
        expect(yield* levelsOf(mug)).toEqual(["10 (10)"]);
        const found = yield* reckon(mug);
        expect(agrees(found)).toBe(true);
        expect(yield* promisesOf(mug)).toHaveLength(6);
      }));
  });
