/**
 * The suites every dialect runs against the sample repository (`widgets.ts`):
 * core's repository and unit-of-work contracts, the agreement of `find`
 * with `Query.run` (cursors included), the allow-list, and commit-time
 * conflicts and rollback.
 */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Config from "effect/Config";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Dialect from "../../src/sql/Dialect.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import {
  NarrowWidgets,
  narrowWidgetsLayer,
  newWidget,
  recorded,
  subject,
  tablesLayer,
  type Widget,
  widgetFields,
  WidgetId,
  Widgets,
  widgetsLayer,
  workSubject,
} from "./widgets.ts";

/** What a dialect's suite runs on: a database with its dialect and a SQL unit of work over it. */
export type Database = Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect | UnitOfWork.UnitOfWork | SqlUnitOfWork.Committer,
  SqlError.SqlError | Config.ConfigError | Dialect.UnsupportedDialect | SqlUnitOfWork.BatchRequired
>;

/** The services each case gets: the database, the tables, the widgets' repository and ids. */
const servicesOf = (database: Database) =>
  Layer.mergeAll(widgetsLayer, narrowWidgetsLayer, tablesLayer, Id.layerSequential).pipe(
    Layer.provideMerge(database),
  );

const hex = (value: number): string => value.toString(16).padStart(12, "0");

/** A tenant of this suite's own, apart from the contracts' tenants. */
const tenantOf = (count: number): Tenancy.TenantId =>
  Tenancy.TenantId.make(`0190a6e4-0000-7000-9000-${hex(count)}`);

/** Runs `self` as a tenant of this suite's and the test actor. */
const asTenant =
  (count: number) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(Tenancy.withTenant(tenantOf(count)), Actor.withActor(Actor.system("sql-suite")));

/** The widgets the agreement cases query: names and codes chosen to catch collation, case and `LIKE` wildcards. */
const seeds = [
  { name: "apple", code: "A_1", n: 3 },
  { name: "Banana", code: "B%2", n: 12 },
  { name: "Zed", code: "Z-3", n: 7 },
  { name: "_under", code: "U-4", n: 1 },
  { name: "Ångström", code: "A-5", n: 10 },
  { name: "apple", code: "A-6", n: 25 },
  { name: "cherry", code: "C\\7", n: 3 },
] as const;

/** An extension of the widgets, whose `mark` may hold values that a store could confuse. */
const Marking = Extension.make({
  entity: "Widget",
  namespace: "acme.márking",
  schema: Schema.Struct({
    tier: Schema.optionalKey(Schema.String),
    points: Schema.optionalKey(Schema.Finite),
    mark: Schema.optionalKey(
      Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Array(Schema.String)]),
    ),
  }),
});

/** Each seed's extensions, in order. */
const extensionSeeds: ReadonlyArray<Extension.Extensions> = [
  { "acme.márking": { tier: "gold", points: 0.1, mark: true } },
  { "acme.márking": { tier: "silver", points: 1e21, mark: 1 } },
  { "acme.márking": { tier: "gold", mark: "1" } },
  { "acme.márking": { mark: "true" } },
  { "acme.márking": { tier: 'it\'s "Ω" \\', mark: ["gold"] } },
  { "acme.other": { tier: "gold" } },
  {},
];

/** Inserts the seeds and archives the third; returns every widget as stored. */
const seed = Effect.fn("seed")(function* () {
  const widgets = yield* Widgets;
  const inserted = yield* Effect.forEach(
    seeds,
    ({ name, code, n: count }, index) =>
      Effect.tap(
        newWidget({ ...widgetFields(count), name, code, extensions: extensionSeeds[index] ?? {} }),
        (widget) => widgets.insert(widget),
      ),
    { concurrency: 1 },
  );
  const third = inserted[2];
  if (third !== undefined) {
    yield* widgets.archive(third.id, 1);
  }
  const all = yield* widgets.find({ archived: "include" }, { limit: 500 });

  return all.items;
});

/** More values than D1 binds in one statement (100). */
const manyCodes = Array.makeBy(150, (index) => `code "${index}"`);

/** The queries `find` must answer as `Query.run` does, by what each exercises. */
const queries: ReadonlyArray<readonly [string, Query.Query<Widget>]> = [
  ["no filter, by id", {}],
  ["text ascending, by code point", { sort: [{ field: "name" }] }],
  ["mixed directions", { sort: [{ field: "name", direction: "desc" }, { field: "weight" }] }],
  [
    "a decimal descending, then text",
    {
      sort: [
        { field: "price", direction: "desc" },
        { field: "name", direction: "asc" },
      ],
    },
  ],
  ["a timestamp, archived included", { sort: [{ field: "madeAt" }], archived: "include" }],
  ["archived only", { archived: "only" }],
  ["eq", { eq: { name: "apple" } }],
  ["in, archived included", { in: { code: ["A_1", "Z-3", "nope"] }, archived: "include" }],
  ["in, on a number", { in: { weight: [0.75, 2.5, 99] } }],
  ["in, on a decimal", { in: { price: [Decimal.make("3.50"), Decimal.make("12.5")] } }],
  ["in, on a timestamp", { in: { madeAt: [DateTime.makeUnsafe("2026-01-12T00:00:00Z")] } }],
  ["in, longer than D1's parameter limit", { in: { code: [...manyCodes, "A-5", "A-6"] } }],
  ["an empty in", { in: { code: [] } }],
  ["a decimal range", { range: { price: { gte: Decimal.make("3.5"), lt: Decimal.make("12.5") } } }],
  [
    "a timestamp range, descending",
    {
      range: { madeAt: { gt: DateTime.makeUnsafe("2026-01-03T00:00:00Z") } },
      sort: [{ field: "madeAt", direction: "desc" }],
    },
  ],
  ["a time there may be none of", { sort: [{ field: "retiredAt" }], archived: "include" }],
  ["those without one last", { sort: [{ field: "retiredAt", direction: "desc" }] }],
  ["a range of it", { range: { retiredAt: { gt: DateTime.makeUnsafe("2027-01-07T00:00:00Z") } } }],
  ["a number range", { range: { weight: { lte: 2.5 } }, sort: [{ field: "weight" }] }],
  ["search, case-insensitive", { search: "APP" }],
  ["search for an underscore", { search: "_" }],
  ["search for a percent sign", { search: "%" }],
  ["search for a backslash", { search: "\\" }],
  ["a blank search", { search: "  " }],
  ["search, sorted", { search: "b%2", sort: [{ field: "code" }] }],
];

/** Conditions on an extension field, and how many of the active seeds meet each. */
const extensionCases: ReadonlyArray<
  readonly [string, Parameters<typeof Marking.where>[0], number]
> = [
  ["text", { tier: "gold" }, 1],
  ["one of several", { tier: ["gold", "silver", "nope"] }, 2],
  ["text that needs escaping", { tier: 'it\'s "Ω" \\' }, 1],
  ["an exact number", { points: [0.1, 1e21] }, 2],
  ["two fields", { tier: "gold", points: 1e21 }, 0],
  ["an empty list", { tier: [] }, 0],
];

const idsOf = (widgets: ReadonlyArray<Widget>) => Array.map(widgets, (widget) => widget.id);

/** Every id `find` returns, page by page. */
const pagesOf = <R>(
  find: (
    request: Page.Request,
  ) => Effect.Effect<Page.Page<Widget>, BizError.ValidationError | BizError.Unavailable, R>,
  cursor: Option.Option<Page.Cursor>,
  seen: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, BizError.ValidationError | BizError.Unavailable, R> =>
  Effect.flatMap(
    find(
      Option.match(cursor, {
        onNone: () => ({ limit: 2 }),
        onSome: (next) => ({ limit: 2, cursor: next }),
      }),
    ),
    (page) =>
      Option.isSome(page.nextCursor) && seen.length < 100
        ? pagesOf(find, page.nextCursor, Array.appendAll(seen, idsOf(page.items)))
        : Effect.succeed(Array.appendAll(seen, idsOf(page.items))),
  );

const memoryPage = (
  rows: ReadonlyArray<Widget>,
  query: Query.Query<Widget>,
  request: Page.Request,
) => Effect.fromResult(Query.run(rows, query, request, { searchable: ["name", "code"] }));

/** The `ValidationError` a query is refused with. */
const invalid = <A, R>(
  self: Effect.Effect<A, BizError.ValidationError | BizError.Unavailable, R>,
): Effect.Effect<BizError.ValidationError, A, R> =>
  Effect.flip(Effect.catchTag(self, "Unavailable", Effect.die));

/** A unit of work over the suite's committer that retries nothing, so a commit's own conflict comes back. */
const unretried = Effect.map(SqlUnitOfWork.Committer, (committer) =>
  UnitOfWork.make(SqlUnitOfWork.journal, committer.commit, { attempts: 1 }),
);

/** Runs `self` outside the open transaction: its writes commit at once, as another command's. */
const outside = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(self, SqlUnitOfWork.journal.current, Option.none());

/** The services of the suites, and whether each case needs a fresh database. */
export interface Suite {
  readonly name: string;
  readonly database: Database;
  readonly buildPerTest: boolean;
  /** Skips a case where the database is not there (Postgres without its URL). */
  readonly guard: (ctx: {
    readonly skip: (note?: string) => void;
  }) => Effect.Effect<void, never, Dialect.Dialect>;
}

/** Registers every suite of a dialect. */
export const suites = ({ name, database, buildPerTest, guard }: Suite): void => {
  const services = servicesOf(database);
  const options = { buildPerTest, excludeTestServices: true };

  layer(services, options)(`the repository contract on ${name}`, (it) => {
    Array.forEach(Testing.repositoryContract(subject), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
  });

  layer(services, options)(`the unit-of-work contract on ${name}`, (it) => {
    Array.forEach(Testing.unitOfWorkContract(workSubject), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
  });

  layer(services, options)(`find on ${name}`, (it) => {
    Array.forEach(queries, ([label, query], index) =>
      it.effect(`agrees with Query.run, page by page: ${label}`, (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const widgets = yield* Widgets;
          const rows = yield* seed();
          const sql = yield* pagesOf((request) => widgets.find(query, request), Option.none(), []);
          const memory = yield* pagesOf(
            (request) => memoryPage(rows, query, request),
            Option.none(),
            [],
          );
          expect(sql).toEqual(memory);
        }).pipe(asTenant(100 + index)),
      ),
    );

    Array.forEach(extensionCases, ([label, where, count], index) =>
      it.effect(`agrees with Query.run on extension fields: ${label}`, (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const widgets = yield* Widgets;
          const rows = yield* seed();
          const query = { extensions: [yield* Marking.where(where)] };
          const sql = yield* widgets.find(query);
          expect(idsOf(sql.items)).toEqual(idsOf((yield* memoryPage(rows, query, {})).items));
          expect(sql.items.length).toBe(count);
        }).pipe(asTenant(150 + index)),
      ),
    );

    it.effect("tells a stored boolean, number, text and list apart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const widgets = yield* Widgets;
        const rows = yield* seed();
        const condition = yield* Marking.where({ tier: "gold" });
        const found = yield* Effect.forEach(
          [[true], [1], ["1"], ["true"], ["gold"], [true, 2], [false, 1]],
          (values) =>
            Effect.gen(function* () {
              const query: Query.Query<Widget> = {
                archived: "include",
                extensions: [{ ...condition, fields: [{ name: "mark", values }] }],
              };
              const sql = yield* widgets.find(query);
              expect(idsOf(sql.items)).toEqual(idsOf((yield* memoryPage(rows, query, {})).items));

              return sql.items.map(({ code }) => code);
            }),
          { concurrency: 1 },
        );
        expect(found).toEqual([["A_1"], ["B%2"], ["Z-3"], ["U-4"], [], ["A_1"], ["B%2"]]);
      }).pipe(asTenant(170)),
    );

    it.effect(
      "continues the in-memory store's cursor, and the in-memory store continues its",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const widgets = yield* Widgets;
          const rows = yield* seed();
          const continued: ReadonlyArray<Query.Query<Widget>> = [
            { sort: [{ field: "price", direction: "desc" }, { field: "name" }] },
            { sort: [{ field: "retiredAt" }] },
            { sort: [{ field: "retiredAt", direction: "desc" }] },
          ];
          yield* Effect.forEach(
            continued,
            Effect.fnUntraced(function* (query) {
              const fromMemory = yield* memoryPage(rows, query, { limit: 2 });
              const cursor = yield* Effect.fromOption(fromMemory.nextCursor);
              const sqlNext = yield* widgets.find(query, { limit: 2, cursor });
              const memoryNext = yield* memoryPage(rows, query, { limit: 2, cursor });
              expect(idsOf(sqlNext.items)).toEqual(idsOf(memoryNext.items));
              const sqlCursor = yield* Effect.fromOption(sqlNext.nextCursor);
              expect(Option.some(sqlCursor)).toEqual(memoryNext.nextCursor);
              const last = yield* memoryPage(rows, query, { limit: 2, cursor: sqlCursor });
              const sqlLast = yield* widgets.find(query, { limit: 2, cursor: sqlCursor });
              expect(idsOf(sqlLast.items)).toEqual(idsOf(last.items));
            }),
            { concurrency: 1, discard: true },
          );
        }).pipe(asTenant(200)),
    );

    it.effect(
      "refuses a field off the allow-list, a cursor for another sort or of other values, and a bad limit",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const widgets = yield* Widgets;
          const narrow = yield* NarrowWidgets;
          yield* seed();
          const unlisted = yield* invalid(narrow.find({ eq: { code: "A_1" } }));
          expect(unlisted.issues[0]?.path).toEqual(["eq", "code"]);
          const sortOff = yield* invalid(narrow.find({ sort: [{ field: "price" }] }));
          expect(sortOff.issues[0]?.path).toEqual(["sort", 0, "field"]);
          const rangeOff = yield* invalid(narrow.find({ range: { weight: { gt: 1 } } }));
          expect(rangeOff.issues[0]?.path).toEqual(["range", "weight"]);
          expect((yield* narrow.find({ eq: { name: "apple" } })).items.length).toBe(2);
          const page = yield* widgets.find({ sort: [{ field: "name" }] }, { limit: 1 });
          const cursor = yield* Effect.fromOption(page.nextCursor);
          const other = yield* invalid(widgets.find({ sort: [{ field: "code" }] }, { cursor }));
          expect(other.issues[0]?.path).toEqual(["cursor"]);
          const forged = Page.encodeCursor({
            sort: "price:asc",
            keys: [Option.some("not a decimal")],
            id: "00000000-0000-7000-8000-000000000001",
          });
          const wrongKind = yield* invalid(
            widgets.find({ sort: [{ field: "price" }] }, { cursor: forged }),
          );
          expect(wrongKind.issues[0]?.path).toEqual(["cursor"]);
          const limit = yield* invalid(widgets.find({}, { limit: 1.5 }));
          expect(limit.issues[0]?.path).toEqual(["limit"]);
        }).pipe(asTenant(201)),
    );
  });

  layer(services, options)(`getMany on ${name}`, (it) => {
    it.effect("adds a caller's conditions to the query's, the tenant's and the cursor's", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const widgets = yield* Widgets;
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.asVoid(seed()).pipe(asTenant(202));
        yield* seed();
        const either = sql`name = ${"apple"} OR name = ${"cherry"}`;
        const query: Query.Query<Widget> = { sort: [{ field: "code" }] };
        const ids = yield* pagesOf(
          (request) => widgets.findWhere(query, request, [either, sql`weight < ${5}`]),
          Option.none(),
          [],
        );
        const found = yield* widgets.getMany(Array.map(ids, (id) => WidgetId.make(id)));
        expect(Array.map(found, ({ code }) => code)).toEqual(["A_1", "C\\7"]);
      }).pipe(asTenant(201)),
    );

    it.effect("returns more entities than D1 binds parameters, in the order asked", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const widgets = yield* Widgets;
        const inserted = yield* Effect.forEach(
          Array.range(1, 120),
          (count) =>
            Effect.tap(newWidget({ ...widgetFields(1), name: `${count}` }), widgets.insert),
          { concurrency: 1 },
        );
        const ids = Array.reverse(idsOf(inserted));
        expect(idsOf(yield* widgets.getMany(ids))).toEqual(ids);
      }).pipe(asTenant(400)),
    );
  });

  layer(services, options)(`commits on ${name}`, (it) => {
    it.effect(
      "a conflict at commit names the version stored, and rolls back the whole batch",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const widgets = yield* Widgets;
          const once = yield* unretried;
          const first = yield* Effect.tap(newWidget(widgetFields(1)), widgets.insert);
          const second = yield* Effect.tap(newWidget(widgetFields(2)), widgets.insert);
          const fresh = yield* newWidget(widgetFields(3));
          const conflict = yield* Effect.flip(
            UnitOfWork.within(
              once,
              Effect.gen(function* () {
                yield* widgets.update(subject.change(first));
                yield* widgets.insert(fresh);
                yield* workSubject.record;
                yield* widgets.update(subject.change(second));
                // Another command commits second at version 2 before this batch.
                yield* outside(widgets.update(subject.change(second)));
              }),
            ),
          );
          expect(conflict).toEqual(
            new BizError.ConcurrencyConflict({
              entity: "Widget",
              id: second.id,
              expected: 1,
              actual: 2,
            }),
          );
          expect((yield* widgets.get(first.id)).audit.version).toBe(1);
          expect(Result.isFailure(yield* Effect.result(widgets.get(fresh.id)))).toBe(true);
          expect(yield* recorded).toBe(0);
          expect((yield* widgets.get(second.id)).audit.version).toBe(2);
        }).pipe(asTenant(300)),
    );

    it.effect("a duplicate insert is AlreadyExists when decided, and a conflict at commit", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const widgets = yield* Widgets;
        const once = yield* unretried;
        const widget = yield* newWidget(widgetFields(4));
        const conflict = yield* Effect.flip(
          UnitOfWork.within(
            once,
            Effect.andThen(widgets.insert(widget), outside(widgets.insert(widget))),
          ),
        );
        expect(conflict).toEqual(
          new BizError.ConcurrencyConflict({
            entity: "Widget",
            id: widget.id,
            expected: 0,
            actual: 1,
          }),
        );
        const again = yield* Effect.flip(widgets.insert(widget));
        expect(again._tag).toBe("AlreadyExists");
      }).pipe(asTenant(301)),
    );
  });
};
