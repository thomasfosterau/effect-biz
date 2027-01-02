/** Integration: a table of facts adds up as JavaScript does, exactly, on each database. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Report from "@thomasfosterau/effect-biz/Report";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { between } from "../../../tests/properties.ts";
import * as Migrations from "../src/Migrations.ts";
import * as Reports from "../src/Reports.ts";
import * as Tables from "../src/Tables.ts";
import type { Database, On } from "./databases.ts";

const Takings = Report.make("example.takings", {
  dimensions: { day: CalendarDate.CalendarDate, shopName: Schema.String },
  measures: { taken: Report.sum(), tips: Report.sum(), sales: Report.count },
});
type Takings = typeof Takings;

const declared = Tables.make((tables) =>
  Reports.declare(tables, "takings", Takings, [["day", "shopName"]]),
);

const module = Migrations.make({
  name: "takings",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_takings",
      declared: Effect.map(declared, ({ table, indexes }) => [table, ...indexes]),
    },
  ],
});

class TakingsStore extends Context.Service<TakingsStore, Report.Store<Takings>>()(
  "test/TakingsStore",
) {}

const storeOver = <E>(database: Layer.Layer<Database, E>) =>
  Layer.effect(TakingsStore, Effect.flatMap(declared, Reports.make)).pipe(
    Layer.provideMerge(Layer.effectDiscard(Migrator.run([Foundation.module, module]))),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const asTenant = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-000000000001")),
    Actor.withActor(Actor.system("orm-suite")),
  );

const amounts = Arbitrary.map(
  Arbitrary.all({ mantissa: between(-9e15, 9e15), scale: between(0, 12) }),
  ({ mantissa, scale }) => BigDecimal.make(BigInt(mantissa), scale),
);

const facts = Arbitrary.all({
  day: Arbitrary.map(between(1, 3), (date) => CalendarDate.CalendarDate.make(`2027-01-0${date}`)),
  // As its characters are, `Z` is before `a`, which no language's order says.
  shopName: Arbitrary.schema(Schema.Literals(["Z", "a", "é", ""])),
  taken: amounts,
  tips: amounts,
});

/** What some records are about, and what was written of them before. */
const histories = Arbitrary.array(
  Arbitrary.all({
    before: Arbitrary.array(facts, { maxLength: 3 }),
    after: Arbitrary.array(facts, { maxLength: 3 }),
  }),
  { maxLength: 8 },
);

const everyPage = <A, E, R>(
  read: (page: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  page: Page.Request = { limit: 2 },
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(page), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) => Effect.map(everyPage(read, { ...page, cursor }), Array.prependAll(items)),
    }),
  );

const total = (values: ReadonlyArray<BigDecimal.BigDecimal>) =>
  Schema.encodeSync(Decimal.Decimal)(BigDecimal.sumAll(values));

/** What the facts come to by shop and day, as the store should say it. */
const expected = (all: ReadonlyArray<Report.Fact<Takings>>) =>
  Array.map(
    Array.sort(
      Record.toEntries(Array.groupBy(all, ({ shopName, day }) => `${shopName} ${day}`)),
      O.mapInput(O.String, ([key]: readonly [string, unknown]) => key),
    ),
    ([key, group]) => [
      key,
      total(Array.map(group, ({ taken }) => taken)),
      total(Array.map(group, ({ tips }) => tips)),
      group.length,
    ],
  );

const reported = Effect.fnUntraced(function* (companyId: Tenancy.CompanyId) {
  const { rows } = yield* TakingsStore;

  return Array.map(
    yield* everyPage((page) =>
      rows({
        companyId,
        dimensions: ["shopName", "day"],
        measures: ["taken", "tips", "sales"],
        ...page,
      }),
    ),
    ({ shopName, day, taken, tips, sales }) => [
      `${shopName} ${day}`,
      total([taken]),
      total([tips]),
      sales,
    ],
  );
});

const newCompany = Id.generate(Tenancy.CompanyId);

const written = Effect.fnUntraced(function* (
  companyId: Tenancy.CompanyId,
  sources: ReadonlyArray<Report.Source<Takings>>,
) {
  const { write } = yield* TakingsStore;
  yield* UnitOfWork.transaction(write(companyId, sources));
});

/** What a table of facts must do, whatever the database. */
export const reportsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(storeOver(database))(`a table of facts, ${name}`, (it) => {
    it.effect("adds up exactly what was written last of each record, a page at a time", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const failure = yield* Arbitrary.checkEffect(
          histories,
          Effect.fnUntraced(function* (history) {
            const companyId = yield* newCompany;
            const sourcesOf = (which: "before" | "after") =>
              Array.map(history, (each, index) => ({
                id: `${companyId}/${index}`,
                facts: each[which],
              }));
            yield* written(companyId, sourcesOf("before"));
            // One at a time, the last first, and again.
            yield* Effect.forEach(
              Array.reverse([...sourcesOf("after"), ...sourcesOf("after")]),
              (source) => written(companyId, [source]),
              { concurrency: 1 },
            );
            expect(yield* reported(companyId)).toEqual(
              expected(Array.flatMap(history, ({ after }) => after)),
            );

            return true;
          }),
          { runs: 25, seed: 42 },
        );
        expect(Arbitrary.formatCheckFailure(failure)).toBeUndefined();
      }).pipe(asTenant),
    );

    it.effect("holds what is asked to some values, and to a range", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { rows } = yield* TakingsStore;
        const companyId = yield* newCompany;
        const dayOf = (date: number) => CalendarDate.CalendarDate.make(`2027-01-0${date}`);
        yield* written(
          companyId,
          Array.map([1, 2, 3, 4], (date) => ({
            id: `held/${date}`,
            facts: [
              {
                day: dayOf(date),
                shopName: date % 2 === 0 ? "even" : "odd",
                taken: Decimal.make(`${date}`),
                tips: Decimal.zero,
              },
            ],
          })),
        );
        const taken = (held: Pick<Report.Request<Takings>, "in" | "range">) =>
          Effect.map(
            rows({ companyId, dimensions: [], measures: ["taken"], ...held }),
            ({ items }) => Array.map(items, (row) => total([row.taken])),
          );
        expect(yield* taken({})).toEqual(["10"]);
        expect(yield* taken({ in: { shopName: ["even", "none"] } })).toEqual(["6"]);
        expect(yield* taken({ range: { day: { gt: dayOf(1), lt: dayOf(4) } } })).toEqual(["5"]);
        expect(yield* taken({ range: { day: { gte: dayOf(2), lte: dayOf(3) } } })).toEqual(["5"]);
        expect(yield* taken({ in: { shopName: ["none"] } })).toEqual(["0"]);
      }).pipe(asTenant),
    );

    it.effect("refuses an amount it can't hold exactly, and a cursor of another question", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { rows } = yield* TakingsStore;
        const companyId = yield* newCompany;
        const source = (id: string, taken: string): Report.Source<Takings> => ({
          id,
          facts: [
            {
              day: CalendarDate.CalendarDate.make("2027-01-01"),
              shopName: id,
              taken: Decimal.make(taken),
              tips: Decimal.zero,
            },
          ],
        });
        yield* Effect.forEach(
          ["0.0000000000001", "9223372036854775808"],
          Effect.fnUntraced(function* (amount) {
            const error = yield* Effect.flip(written(companyId, [source("finer", amount)]));
            expect(error).toMatchObject({ code: "orm.report-amount" });
          }),
          { concurrency: 1 },
        );
        yield* written(companyId, [source("one", "1"), source("two", "2")]);
        const { nextCursor } = yield* rows({
          companyId,
          dimensions: ["shopName"],
          measures: ["sales"],
          limit: 1,
        });
        const error = yield* Effect.flip(
          rows({
            companyId,
            dimensions: ["day"],
            measures: ["sales"],
            ...Option.match(nextCursor, { onNone: () => ({}), onSome: (cursor) => ({ cursor }) }),
          }),
        );
        expect(error).toMatchObject({ _tag: "ValidationError" });
      }).pipe(asTenant),
    );
  });
