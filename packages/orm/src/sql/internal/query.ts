/**
 * Core's `Query` and `Page.Request` as one SQL `SELECT`: the effect-ext
 * query `Query.lower` makes of them, compiled to the `WHERE` (with the
 * tenant) and the `ORDER BY`, fetching one row more than the page to know
 * whether another follows. The allow-list and every value are checked first.
 * It agrees with `Query.run`, core's pure interpreter, and reads and writes
 * the same cursors.
 *
 * @internal
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as ExtQuery from "@thomasfosterau/effect-ext/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import type * as Statement from "effect/sql/Statement";
import type * as Dialect from "../Dialect.js";

/**
 * How a column compares and sorts: `text` (code-point order, `COLLATE "C"`
 * on Postgres), `id` (a UUID, never collated), `number`, `boolean`,
 * `timestamp` (`timestamptz`, or ISO-8601 text, which sorts in time order)
 * or `decimal` (`numeric`, or canonical text compared as `REAL` on SQLite
 * and D1).
 */
export type Kind = "text" | "id" | "number" | "boolean" | "timestamp" | "decimal";

/** A column codec with no services: what a repository's fields are built from. */
export type Codec = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

/** An allow-listed field: its column, how it compares, and the codec its values are bound through. */
export interface Filterable {
  readonly column: string;
  readonly kind: Kind;
  readonly codec: Codec;
  /** Whether the field is an `Option`, so that the column may be null. */
  readonly isOptional: boolean;
}

/** What the translation needs to know about the table. */
export interface Spec {
  readonly sql: SqlClient.SqlClient;
  readonly dialect: Dialect.Name;
  readonly table: string;
  /** The allow-listed fields, by field name (the id included). */
  readonly filterable: HashMap.HashMap<string, Filterable>;
  /** The columns `search` matches, by field name. */
  readonly searchable: HashMap.HashMap<string, string>;
  /** The JSON column of an extensible entity's extensions. */
  readonly extensions: Option.Option<string>;
}

/** The statement of one page, and the page size it fetches one row beyond. */
export interface Select {
  readonly statement: Statement.Statement<SqlConnection.Row>;
  readonly limit: number;
}

/** A value a driver binds for a filter: what a scalar column codec encodes to. */
const Bound = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Date]);

/** A value a driver binds for a filter. */
type Bound = typeof Bound.Type;

type Fragment = Statement.Fragment;
type Path = ReadonlyArray<string | number>;

const issue = (path: Path, message: string): BizError.ValidationError =>
  new BizError.ValidationError({ issues: [new BizError.Issue({ path, message })] });

const invalidCursor = (): BizError.ValidationError =>
  issue(["cursor"], "Not a cursor for this query");

/** The allow-listed field, or a `ValidationError` at `path`. */
const filterableOf = (
  spec: Spec,
  field: string,
  path: Path,
): Effect.Effect<Filterable, BizError.ValidationError> =>
  Effect.fromOption(HashMap.get(spec.filterable, field), () =>
    issue(path, "Not a filterable field of this repository"),
  );

/** A value as its field's column stores it, or the `ValidationError` of `orElse`. */
const encode = (
  filterable: Filterable,
  value: Page.Key,
  orElse: () => BizError.ValidationError,
): Effect.Effect<Bound, BizError.ValidationError> =>
  Effect.mapError(
    Effect.flatMap(
      Schema.encodeUnknownEffect(filterable.codec)(
        filterable.isOptional ? Option.some(value) : value,
      ),
      Schema.decodeUnknownEffect(Bound),
    ),
    orElse,
  );

/** Whether the dialect compares the column's decimal text as a number (SQLite and D1). */
const castsDecimal = (spec: Pick<Spec, "dialect">, filterable: Filterable): boolean =>
  filterable.kind === "decimal" && spec.dialect !== "postgres";

/** The column as it orders: by code point on Postgres, a decimal as `REAL` on SQLite and D1. */
export const ordered = (spec: Pick<Spec, "sql" | "dialect">, filterable: Filterable): Fragment => {
  const { sql } = spec;
  if (filterable.kind === "text" && spec.dialect === "postgres") {
    return sql`${sql(filterable.column)} COLLATE "C"`;
  }
  return castsDecimal(spec, filterable)
    ? sql`CAST(${sql(filterable.column)} AS REAL)`
    : sql`${sql(filterable.column)}`;
};

/** A sort key: a missing value is before every other, as it is on SQLite and D1. */
const sortKey = (spec: Spec, filterable: Filterable, direction: "asc" | "desc"): Fragment => {
  const nulls = filterable.isOptional && spec.dialect === "postgres";
  const order =
    direction === "desc"
      ? `DESC${nulls ? " NULLS LAST" : ""}`
      : `ASC${nulls ? " NULLS FIRST" : ""}`;
  return spec.sql`${ordered(spec, filterable)} ${spec.sql.literal(order)}`;
};

/** A bound value as it orders against {@link ordered}. */
const orderedValue = (spec: Spec, filterable: Filterable, value: Bound): Fragment =>
  castsDecimal(spec, filterable) ? spec.sql`CAST(${value} AS REAL)` : spec.sql`${value}`;

/** The comparison operators, as SQL. */
const operators: Readonly<Record<ExtQuery.CompareOp, string>> = {
  eq: "=",
  ne: "<>",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
};

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** A list as the JSON array `json_each` reads: a number keeps an exponent, so it is read as `REAL`, exactly. */
const jsonArray = (values: ReadonlyArray<Bound>): string =>
  `[${Array.map(values, (value) => (Predicate.isNumber(value) ? value.toExponential() : toJson(value))).join()}]`;

/**
 * Whether a column is one of `values`. SQLite and D1 bind the list as one
 * JSON parameter, since D1 allows a statement 100 parameters.
 */
export const anyOf = (
  { sql, dialect }: Pick<Spec, "sql" | "dialect">,
  column: Fragment,
  values: Array.NonEmptyReadonlyArray<Bound>,
): Fragment =>
  dialect === "postgres"
    ? sql`${column} IN ${sql.in(values)}`
    : sql`${column} IN (SELECT value FROM json_each(${jsonArray(values)}))`;

/** `LIKE`'s wildcards and its escape character, escaped, so the search is a plain substring. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/**
 * A `Text` test of {@link Query.lower}: its lower-case value as a
 * case-insensitive substring of a searchable column, `ILIKE` on Postgres,
 * `instr(lower(…), …)` on SQLite and D1, whose `LIKE` patterns D1 limits to 50
 * bytes.
 */
const textClause = (spec: Spec, { field, value }: ExtQuery.Text): Fragment => {
  const { sql } = spec;
  const column = sql(Option.getOrElse(HashMap.get(spec.searchable, field), () => field));
  return spec.dialect === "postgres"
    ? sql`${column} ILIKE ${`%${escapeLike(value)}%`} ESCAPE '\\'`
    : sql`instr(lower(${column}), ${value}) > 0`;
};

/** A checked field: {@link checkReferences} has refused any other before an expression is compiled. */
const checkedField = (spec: Spec, field: string): Effect.Effect<Filterable> =>
  Effect.orDie(filterableOf(spec, field, [field]));

/** A value of an expression, when it is a key: `Query.lower` compares to nothing else. */
const keyOf = Option.liftPredicate(Page.isKey);

const checkedValue = (filterable: Filterable, key: Option.Option<Page.Key>): Effect.Effect<Bound> =>
  Option.match(key, {
    onNone: () => Effect.die("A query compares only to keys"),
    onSome: (value) =>
      Effect.orDie(encode(filterable, value, () => issue([], "Not a value of this field"))),
  });

const compareClause = (spec: Spec, { field, op, value }: ExtQuery.Compare) =>
  Effect.gen(function* () {
    const filterable = yield* checkedField(spec, field);
    const encoded = yield* checkedValue(filterable, keyOf(value));

    const operator = spec.sql.literal(operators[op]);
    // Equality is of the stored value; an ordering comparison is of what the column orders by.
    return op === "eq" || op === "ne"
      ? spec.sql`${spec.sql(filterable.column)} ${operator} ${encoded}`
      : spec.sql`${ordered(spec, filterable)} ${operator} ${orderedValue(spec, filterable, encoded)}`;
  });

const inClause = (spec: Spec, { field, values }: ExtQuery.In) =>
  Effect.gen(function* () {
    const filterable = yield* checkedField(spec, field);
    const encoded = yield* Effect.forEach(
      values,
      (value) => checkedValue(filterable, keyOf(value)),
      {
        concurrency: 1,
      },
    );

    return Array.isReadonlyArrayNonEmpty(encoded)
      ? anyOf(spec, spec.sql`${spec.sql(filterable.column)}`, encoded)
      : spec.sql.literal("1 = 0");
  });

const presentClause = (spec: Spec, field: string): Effect.Effect<Fragment> =>
  field === Query.archivedAtField
    ? Effect.succeed(spec.sql`archived_at IS NOT NULL`)
    : Effect.map(
        checkedField(spec, field),
        ({ column }) => spec.sql`${spec.sql(column)} IS NOT NULL`,
      );

const clauses = (spec: Spec, filters: ReadonlyArray<ExtQuery.Expr>) =>
  Effect.forEach(filters, (filter) => clause(spec, filter), { concurrency: 1 });

/** An expression of `Query.lower` as SQL, over the fields {@link checkReferences} allowed. */
const clause = (spec: Spec, expr: ExtQuery.Expr): Effect.Effect<Fragment> =>
  Match.valueTags(expr, {
    All: () => Effect.succeed<Fragment>(spec.sql.literal("1 = 1")),
    Compare: (node) => compareClause(spec, node),
    In: (node) => inClause(spec, node),
    Text: (node) => Effect.succeed(textClause(spec, node)),
    Present: ({ field }) => presentClause(spec, field),
    // `Query.lower` relates no entities.
    Exists: ({ relationship }) => Effect.die(`${relationship} is not a relationship`),
    And: ({ filters }) => Effect.map(clauses(spec, filters), (all): Fragment => spec.sql.and(all)),
    Or: ({ filters }) =>
      Array.isReadonlyArrayNonEmpty(filters)
        ? Effect.map(clauses(spec, filters), (any): Fragment => spec.sql.or(any))
        : Effect.succeed(spec.sql.literal("1 = 0")),
    Not: ({ filter }) => Effect.map(clause(spec, filter), (inner) => spec.sql`NOT (${inner})`),
  });

/** Whether an extension's field holds one of `values`, as `Extension.matches` compares them. */
const extensionField = (
  { sql, dialect }: Spec,
  column: string,
  path: readonly [namespace: string, field: string],
  values: Array.NonEmptyReadonlyArray<Extension.Scalar>,
): Fragment => {
  const [namespace, field] = path;
  if (dialect === "postgres") {
    // Containment, which one GIN index on the column serves for every extension.
    return sql.or(
      Array.map(
        values,
        (value) =>
          sql`${sql(column)} @> CAST(${toJson({ [namespace]: { [field]: value } })} AS jsonb)`,
      ),
    );
  }
  const at = `$."${namespace}"."${field}"`;
  const type = sql`json_type(${sql(column)}, ${at})`;
  // SQLite reads a JSON boolean as 1 or 0, so its type tells it from a number.
  const [flags, scalars] = Array.partition(values, (value) =>
    Predicate.isBoolean(value) ? Result.succeed(`${value}`) : Result.fail(value),
  );
  return sql.or([
    ...(Array.isReadonlyArrayNonEmpty(scalars)
      ? [
          sql`(${type} NOT IN ('true', 'false') AND ${anyOf({ sql, dialect }, sql`json_extract(${sql(column)}, ${at})`, scalars)})`,
        ]
      : []),
    ...(Array.isReadonlyArrayNonEmpty(flags) ? [anyOf({ sql, dialect }, type, flags)] : []),
  ]);
};

/** The query's conditions on extension fields; a `ValidationError` where the entity has none. */
const extensionClauses = (
  spec: Spec,
  conditions: ReadonlyArray<Extension.Condition>,
): Effect.Effect<ReadonlyArray<Fragment>, BizError.ValidationError> =>
  Array.isReadonlyArrayNonEmpty(conditions)
    ? Effect.map(
        Effect.fromOption(spec.extensions, () =>
          issue(["extensions"], "Not a filterable field of this repository"),
        ),
        (column) =>
          Array.flatMap(conditions, ({ extension, fields }) =>
            Array.map(fields, ({ name, values }) =>
              Array.isReadonlyArrayNonEmpty(values)
                ? extensionField(spec, column, [extension.namespace, name], values)
                : spec.sql.literal("1 = 0"),
            ),
          ),
      )
    : Effect.succeed([]);

/** Refuses a cursor whose keys are not values of the query's sort fields. */
const checkPosition = <A>(
  spec: Spec,
  query: Query.Query<A>,
  { keys, id }: Page.Position,
): Effect.Effect<void, BizError.ValidationError> => {
  const sort = query.sort ?? [];
  const values: ReadonlyArray<readonly [string, Option.Option<Page.Key>]> = [
    ...Array.zip(
      Array.map(sort, ({ field }) => field),
      keys,
    ),
    ["id", Option.some(id)],
  ];
  return keys.length === sort.length
    ? Effect.forEach(
        values,
        ([field, key]) =>
          Effect.flatMap(filterableOf(spec, field, ["cursor"]), (filterable) =>
            Option.match(key, {
              onNone: () => Effect.void,
              onSome: (value) => Effect.asVoid(encode(filterable, value, invalidCursor)),
            }),
          ),
        { concurrency: 1, discard: true },
      )
    : Effect.fail(invalidCursor());
};

/**
 * Refuses a query that names a field off the allow-list or compares one to a
 * value its column cannot hold, each at its path in the query.
 */
const checkReferences = <A>(
  spec: Spec,
  query: Query.Query<A>,
): Effect.Effect<void, BizError.ValidationError> =>
  Effect.forEach(
    Query.references(query),
    ({ field, path, values }) =>
      Effect.flatMap(filterableOf(spec, field, path), (filterable) =>
        Effect.forEach(
          values,
          (value) => encode(filterable, value, () => issue(path, "Not a value of this field")),
          { concurrency: 1, discard: true },
        ),
      ),
    { concurrency: 1, discard: true },
  );

/**
 * One page's `SELECT` of the tenant's rows matching the query: a field off
 * the allow-list, a malformed value, a bad cursor or limit is a
 * `ValidationError`.
 */
export const select = <A>(
  spec: Spec,
  tenantId: Tenancy.TenantId,
  query: Query.Query<A>,
  request: Page.Request,
  conditions: ReadonlyArray<Fragment>,
): Effect.Effect<Select, BizError.ValidationError> =>
  Effect.gen(function* () {
    const { sql } = spec;
    const limit = yield* Effect.fromResult(Page.limitOf(request));
    const position = yield* Effect.fromResult(Query.positionOf(query, request));
    yield* checkReferences(spec, query);
    if (Option.isSome(position)) {
      yield* checkPosition(spec, query, position.value);
    }
    const lowered = Query.lower(
      query,
      { searchable: Array.fromIterable(HashMap.keys(spec.searchable)) },
      position,
    );
    const where = sql.and([
      yield* clause(spec, lowered.filter),
      ...(yield* extensionClauses(spec, query.extensions ?? [])),
      // Each in brackets, so that an `OR` in one stays inside it.
      ...Array.map(conditions, (condition) => sql`(${condition})`),
    ]);
    const orderBy = yield* Effect.forEach(
      lowered.sort,
      ({ field, direction }) =>
        Effect.map(checkedField(spec, field), (filterable) => sortKey(spec, filterable, direction)),
      { concurrency: 1 },
    );

    return {
      statement: sql`SELECT * FROM ${sql(spec.table)} WHERE tenant_id = ${tenantId} AND ${where} ORDER BY ${sql.csv(orderBy)} LIMIT ${limit + 1}`,
      limit,
    };
  });
