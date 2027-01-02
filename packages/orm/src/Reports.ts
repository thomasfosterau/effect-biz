/**
 * Keeps the facts of a report (`@thomasfosterau/effect-biz/Report`) in a
 * table of the host's database, and adds them up there.
 *
 * A module declares the table of each of its reports with {@link declare},
 * in migrations of its own, and makes the store over it with {@link make}.
 *
 * SQLite and D1 add up no decimal exactly, so a sum is kept as two whole
 * numbers: what is before the point, and the twelve digits after it.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Report from "@thomasfosterau/effect-biz/Report";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as OrmColumn from "@thomasfosterau/effect-orm/Column";
import { snakeCase } from "@thomasfosterau/effect-orm/Column";
import * as Database from "@thomasfosterau/effect-orm/Database";
import {
  and,
  eq,
  type Expr,
  gt,
  gte,
  inArray,
  lt,
  lte,
  or,
  sql as expression,
} from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import type * as Index from "@thomasfosterau/effect-orm/TableIndex";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Statements from "./Statements.js";
import type * as Tables from "./Tables.js";

/** The columns of every table of facts: whose they are, and what record they are of. */
const keyColumns = (tables: Tables.Declare) => ({
  tenantId: tables.id(Tenancy.TenantId),
  companyId: tables.id(Tenancy.CompanyId),
  recordId: tables.text(Schema.String),
  recordLine: tables.integer(Schema.Int),
});

/** A table of facts. Its type names only the columns that every one has. */
export type FactTable = Tables.TableOf<string, ReturnType<typeof keyColumns>>;

/** What a module declares for a report, and what the report's store reads and writes. */
export interface Declared<R extends Report.Any> {
  /** The report. */
  readonly report: R;
  /** The table of its facts. */
  readonly table: FactTable;
  /** The table's indexes. */
  readonly indexes: ReadonlyArray<Index.Index>;
}

/** The digits after the point that are kept: as many as a unit of measure may have. */
const digits = 12;

/** The names of the columns of a sum. */
const wholeOf = (sum: string) => `${sum}Whole`;
const fractionOf = (sum: string) => `${sum}Fraction`;

/** The names of a report's sums. */
const sumsOf = ({ measures }: Report.Any): ReadonlyArray<string> =>
  Record.keys(Record.filter(measures, ({ _tag }) => _tag === "Sum"));

/** A column of a table of facts by its field, which the table was declared with. */
const columnOf = (table: FactTable, field: string): Table.AnyColumn => {
  const columns: Readonly<Record<string, Table.AnyColumn>> = Table.getColumns(table);
  // SAFETY: a field is the name of a dimension or of a sum of the report that declared the table.
  return columns[field] as Table.AnyColumn;
};

/**
 * Declares the table of a report's facts, and the index that finds those of a
 * record. Name in `indexes` the dimensions that requests are held to, such as
 * `[["day"], ["variantId", "day"]]`. A dimension is in the order of its
 * characters, whatever the database's collation.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as Reports from "@thomasfosterau/effect-biz-orm/Reports";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 *
 * const Takings = Report.make("example.takings", {
 *   dimensions: { shop: Schema.String },
 *   measures: { taken: Report.sum(), sales: Report.count },
 * });
 * const declared = Tables.make((tables) =>
 *   Reports.declare(tables, "takings", Takings, [["shop"]]),
 * );
 *
 * // For a version of the module's migrations.
 * const all = Effect.map(declared, ({ table, indexes }) => [table, ...indexes]);
 * Effect.runPromise(all.pipe(Effect.provide(Testing.layerSqlite))).then(({ length }) =>
 *   console.log(length),
 * ); // 3
 * ```
 */
export const declare = <R extends Report.Any>(
  tables: Tables.Declare,
  name: string,
  report: R,
  indexes: ReadonlyArray<ReadonlyArray<Report.DimensionOf<R>>>,
): Declared<R> => {
  const text = tables.dialect.name === "postgres" ? 'text COLLATE "C"' : "text";
  const table = tables.table(name, {
    ...keyColumns(tables),
    ...Record.map(report.dimensions, (dimension) => OrmColumn.custom(text, dimension)),
    ...Record.fromEntries(
      Array.flatMap(sumsOf(report), (sum) => [
        [wholeOf(sum), tables.wholeNumber()] as const,
        [fractionOf(sum), tables.wholeNumber()] as const,
      ]),
    ),
  });
  const { tenantId, companyId, recordId, recordLine } = Table.getColumns(table);

  return {
    report,
    table,
    indexes: [
      tables.index(table, "record_key", [tenantId, recordId, recordLine], { unique: true }),
      ...Array.map(indexes, (dimensions) =>
        tables.index(table, `${snakeCase(Array.join(dimensions, "_"))}_idx`, [
          tenantId,
          companyId,
          ...Array.map(dimensions, (dimension) => columnOf(table, dimension)),
        ]),
      ),
    ],
  };
};

/** The most that a whole number of a column may be. */
const most = 2n ** 63n - 1n;

/** An amount as the whole numbers of its columns, or none when they can't hold it exactly. */
const split = (amount: BigDecimal.BigDecimal) => {
  const { value, scale } = BigDecimal.scale(amount, digits);
  const unit = 10n ** BigInt(digits);
  const whole = value / unit;
  return BigDecimal.equals(BigDecimal.make(value, scale), amount) && whole <= most && -whole <= most
    ? Option.some({ whole, fraction: value % unit })
    : Option.none();
};

const join = (whole: bigint, fraction: bigint) =>
  BigDecimal.normalize(
    BigDecimal.sum(BigDecimal.fromBigInt(whole), BigDecimal.make(fraction, digits)),
  );

/** A fact as the values of its columns. */
const valuesOf = Effect.fnUntraced(function* (
  report: Report.Any,
  fact: Readonly<Record<string, unknown>>,
) {
  const sums = yield* Effect.forEach(
    sumsOf(report),
    (sum) =>
      Option.match(
        Option.flatMap(Option.liftPredicate(fact[sum], BigDecimal.isBigDecimal), split),
        {
          onNone: () =>
            Effect.fail(
              new BizError.BusinessRuleViolation({
                code: "orm.report-amount",
                reason: `${report.name} keeps an amount of no more than ${digits} digits after the point`,
                details: Option.some({ report: report.name, measure: sum }),
              }),
            ),
          onSome: ({ whole, fraction }) =>
            Effect.succeed([[wholeOf(sum), whole] as const, [fractionOf(sum), fraction] as const]),
        },
      ),
    { concurrency: 1 },
  );

  return {
    ...Record.map(report.dimensions, (_, dimension) => fact[dimension]),
    ...Record.fromEntries(Array.flatten(sums)),
  };
});

/** What the pages of a request are ordered by, which their cursors carry. */
const orderOf = (dimensions: ReadonlyArray<string>) => Array.join(dimensions, ",");

/** The row that a request's page starts after, as the text of each of its dimensions. */
const startOf = ({
  cursor,
  dimensions,
}: Report.Request<Report.Any>): Result.Result<
  Option.Option<ReadonlyArray<string>>,
  BizError.ValidationError
> =>
  cursor === undefined
    ? Result.succeed(Option.none())
    : Result.flatMap(Page.decodeCursor(cursor, orderOf(dimensions)), ({ keys }) => {
        const values = Array.filter(Array.getSomes(keys), Predicate.isString);
        return Array.isReadonlyArrayNonEmpty(values) && values.length === dimensions.length
          ? Result.succeed(Option.some(values))
          : Result.fail(Page.invalidCursor());
      });

type Text = Expr<string, string>;

/** Rows after one with these values: `a > ? OR (a = ? AND b > ?)`. */
const isAfter = (columns: ReadonlyArray<Text>, values: ReadonlyArray<string>) => {
  const keys = Array.zip(columns, values);
  return or(
    ...Array.map(keys, ([column, value], index) =>
      and(
        ...Array.map(Array.take(keys, index), ([before, same]) => eq(before, same)),
        gt(column, value),
      ),
    ),
  );
};

/** What each bound of a range compares a column by. */
const comparisons = { gt, gte, lt, lte };
const bounds = ["gt", "gte", "lt", "lte"] as const;

/** How many ids a statement names: D1 allows it a hundred parameters. */
const maxIds = 90;

/** What a column of an answer may be read as. */
type Cell = string | number | bigint;

/** A row as it is read: text for a dimension, and whole numbers for a measure. */
type Found = Readonly<Record<string, Cell>>;

/** What a measure of a row that was read comes to. */
const totalOf = (measure: string, row: Found) => {
  const { [wholeOf(measure)]: whole, [fractionOf(measure)]: fraction } = row;
  return Predicate.isBigInt(whole) && Predicate.isBigInt(fraction)
    ? join(whole, fraction)
    : row[measure];
};

/**
 * The store of a report's facts, over the table that the module's migrations
 * made of what {@link declare} gives.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as Reports from "@thomasfosterau/effect-biz-orm/Reports";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 *
 * const Takings = Report.make("example.takings", {
 *   dimensions: { shop: Schema.String },
 *   measures: { taken: Report.sum(), sales: Report.count },
 * });
 * const declared = Tables.make((tables) =>
 *   Reports.declare(tables, "takings", Takings, [["shop"]]),
 * );
 *
 * // What a module's layer provides, once the migrations have run.
 * export const store = Effect.flatMap(declared, Reports.make);
 *
 * console.log(Effect.isEffect(store)); // true
 * ```
 */
export const make = Effect.fnUntraced(function* <R extends Report.Any>({
  report,
  table,
}: Declared<R>) {
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(Client.make(Database.make("reports", { table })));
  const committer = yield* SqlUnitOfWork.Committer;
  const services = yield* Effect.context<SqlClient.SqlClient>();
  const columns = Table.getColumns(table);
  const replaced = Record.map(
    Record.filter({ ...columns }, (_, field) => field !== "tenantId"),
    (column: Table.AnyColumn) => expression`excluded.${expression.identifier(column.name)}`,
  );
  /** A dimension as the text that it is stored as. */
  const textOf = (dimension: string): Text =>
    expression`${columnOf(table, dimension)}`.as(Schema.String);
  /** Values of a dimension as that text. */
  const encoded = (dimension: string, values: ReadonlyArray<unknown>) =>
    Effect.forEach(
      Array.cartesian(Array.fromOption(Record.get(report.dimensions, dimension)), values),
      ([schema, value]) => Effect.orDie(Schema.encodeUnknownEffect(schema)(value)),
      { concurrency: 1 },
    );
  /** A dimension of a row that was read. */
  const decoded = (dimension: string, row: Found) =>
    Effect.map(
      Effect.forEach(
        Array.fromOption(Record.get(report.dimensions, dimension)),
        (schema) => Effect.orDie(Schema.decodeUnknownEffect(schema)(row[dimension])),
        { concurrency: 1 },
      ),
      Array.map((value) => [dimension, value] as const),
    );

  const conditionsOf = Effect.fnUntraced(function* (request: Report.Request<Report.Any>) {
    const among = yield* Effect.forEach(
      Record.toEntries(request.in ?? {}),
      ([dimension, values = []]) =>
        Effect.map(encoded(dimension, values), (texts) => inArray(textOf(dimension), texts)),
      { concurrency: 1 },
    );
    const within = yield* Effect.forEach(
      Array.cartesian(Record.toEntries(request.range ?? {}), bounds),
      ([[dimension, range], bound]) =>
        Effect.map(
          encoded(dimension, Option.toArray(Option.fromUndefinedOr(range?.[bound]))),
          Array.map((text) => comparisons[bound](textOf(dimension), text)),
        ),
      { concurrency: 1 },
    );

    return [...among, ...Array.flatten(within)];
  });

  const store: Report.Store<R> = {
    write: Effect.fnUntraced(function* (companyId, sources) {
      const tenantId = yield* Tenancy.currentTenant;
      // In the order of their ids, so that two that write the same wait, and lock neither out.
      const records = Array.sort(
        sources,
        O.mapInput(O.String, ({ id }: Report.Source<R>) => id),
      );
      const removals = yield* Effect.forEach(
        Array.chunksOf(records, maxIds),
        (some) =>
          Statements.statement(
            db.deleteFrom(table).where(
              and(
                eq(columns.tenantId, tenantId),
                inArray(
                  columns.recordId,
                  Array.map(some, ({ id }) => id),
                ),
              ),
            ),
          ),
        { concurrency: 1 },
      );
      const rows = yield* Effect.forEach(
        Array.flatMap(records, ({ id: recordId, facts }) =>
          Array.map(facts, (fact, recordLine) => ({ recordId, recordLine, fact })),
        ),
        ({ recordId, recordLine, fact }) =>
          Effect.map(valuesOf(report, fact), (values) => ({
            ...values,
            tenantId,
            companyId,
            recordId,
            recordLine,
          })),
        { concurrency: 1 },
      );
      // Another that writes the same record meanwhile has removed nothing, and writes over it.
      const additions = yield* Statements.insertAll(table, rows, (some) =>
        db
          .insert(table)
          .values(some)
          .onConflictDoUpdate({
            target: [columns.tenantId, columns.recordId, columns.recordLine],
            set: replaced,
          }),
      );
      yield* Effect.forEach(
        [...removals, ...additions],
        (statement) => SqlUnitOfWork.stage(committer, SqlUnitOfWork.unguarded(statement)),
        { concurrency: 1, discard: true },
      );
    }, Effect.provideContext(services)),

    rows: Effect.fnUntraced(function* <
      K extends Report.DimensionOf<R>,
      L extends Report.MeasureOf<R>,
    >(request: Report.Request<R, K, L>) {
      const tenantId = yield* Tenancy.currentTenant;
      const limit = yield* Effect.fromResult(Page.limitOf(request));
      const asked: Report.Request<Report.Any> = request;
      const { dimensions, measures } = asked;
      const start = yield* Effect.fromResult(startOf(asked));
      const conditions = yield* conditionsOf(asked);
      const grouped = Array.map(dimensions, textOf);
      const selection: Readonly<Record<string, Expr<Cell, string>>> = Record.fromEntries([
        ...Array.zip(dimensions, grouped),
        ...Array.flatMap(
          measures,
          (measure): ReadonlyArray<readonly [string, Expr<Cell, string>]> =>
            report.measures[measure]?._tag === "Count"
              ? [[measure, expression`CAST(COUNT(*) AS integer)`.as(Schema.Int)]]
              : Array.map([wholeOf(measure), fractionOf(measure)], (field) => [
                  field,
                  Statements.sum(expression`${columnOf(table, field)}`.as(Schema.BigInt)),
                ]),
        ),
      ]);
      const query = db
        .select(selection)
        .from(table)
        .where(
          and(
            eq(columns.tenantId, tenantId),
            eq(columns.companyId, request.companyId),
            ...conditions,
            ...Array.map(Option.toArray(start), (values) => isAfter(grouped, values)),
          ),
        )
        .orderBy(...grouped)
        .limit(limit + 1);
      const found: ReadonlyArray<Found> = yield* Statements.read(
        Array.isReadonlyArrayNonEmpty(grouped) ? query.groupBy(...grouped) : query,
      );
      const items: ReadonlyArray<unknown> = yield* Effect.forEach(
        Array.take(found, limit),
        (row) =>
          Effect.map(
            Effect.forEach(dimensions, (dimension) => decoded(dimension, row), { concurrency: 1 }),
            (values) =>
              Record.fromEntries([
                ...Array.flatten(values),
                ...Array.map(measures, (measure) => [measure, totalOf(measure, row)] as const),
              ]),
          ),
        { concurrency: 1 },
      );
      const next = found.length > limit ? Array.last(found.slice(0, limit)) : Option.none();

      return {
        // SAFETY: each row has the dimensions, decoded, and the measures that were asked for.
        items: items as ReadonlyArray<Report.Row<R, K, L>>,
        nextCursor: Option.map(next, (row) =>
          Page.encodeCursor({
            sort: orderOf(dimensions),
            keys: Array.map(dimensions, (dimension) =>
              Option.liftPredicate(row[dimension], Predicate.isString),
            ),
            id: "",
          }),
        ),
      };
    }, Effect.provideContext(services)),
  };
  return store;
});
