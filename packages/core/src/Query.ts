/**
 * A small, typed filter and sort spec over an entity's fields, and its pure
 * interpreter.
 *
 * A {@link Query} names fields of the entity it filters: `eq` and `in` on
 * any scalar field (a string, number, boolean, `DateTime.Utc` or
 * `BigDecimal`), `range` (`gt` / `gte` / `lt` / `lte`) on an ordered one, a
 * text `search` hint, the `archived` flag (`"exclude"` by default,
 * `"include"` or `"only"`), conditions on a host's own `extensions` fields
 * and a `sort`. {@link lower} turns it into an
 * effect-ext `Query`, which every repository layer interprets: the in-memory
 * one with {@link run}, a SQL one as a `WHERE` / `ORDER BY` (where `search`
 * may use full-text search instead of {@link run}'s case-insensitive
 * substring match over the repository's searchable fields).
 *
 * Results are ordered by the sort keys, then by id, so the order is total
 * and stable, and {@link run} pages it with `./Page`'s cursors.
 *
 * See {@link run} for an example.
 *
 * @module
 */

import * as ExtQuery from "@thomasfosterau/effect-ext/Query";
import * as Array from "effect/Array";
import { flow } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Audit from "./Audit.js";
import type * as BizError from "./BizError.js";
import * as Extension from "./Extension.js";
import * as SortKey from "./Query.internal.js";
import * as Page from "./Page.js";

/** A value a query compares by: one of `./Page`'s keys. */
export type Value = Page.Key;

/** A value a range or sort orders by: a {@link Value} other than a boolean. */
export type Ordered = Exclude<Value, boolean>;

/** What a field holds, when it holds something. */
export type Present<T> = T extends Option.Option<infer V> ? V : T;

/** The names of `A`'s fields whose values are `V`s. */
export type FieldsOf<A, V> = {
  readonly [K in keyof A]-?: A[K] extends V ? K : never;
}[keyof A] &
  string;

/** The names of `A`'s fields whose values are `V`s, or are when there is one. */
export type OptionalFieldsOf<A, V> = {
  readonly [K in keyof A]-?: Present<A[K]> extends V ? K : never;
}[keyof A] &
  string;

/** Bounds on an ordered field; every bound given must hold. */
export interface Range<V> {
  /** Greater than. */
  readonly gt?: V;
  /** Greater than or equal to. */
  readonly gte?: V;
  /** Less than. */
  readonly lt?: V;
  /** Less than or equal to. */
  readonly lte?: V;
}

/** Which archived entities a query sees: none (the default), all, or only them. */
export type Archived = "exclude" | "include" | "only";

/** The direction of a sort key. */
export type Direction = "asc" | "desc";

/** One sort key: an ordered field and its direction (`"asc"` by default). */
export interface Sort<A> {
  /** The field to sort by. An entity without a value of it is before all that have one. */
  readonly field: OptionalFieldsOf<A, Ordered>;
  /** Ascending (the default) or descending. */
  readonly direction?: Direction;
}

/**
 * A filter and sort over the fields of `A`; every condition given must hold,
 * and none holds of a field that is `None`.
 */
export interface Query<A> {
  /** Fields that must equal the value given. */
  readonly eq?: { readonly [K in OptionalFieldsOf<A, Value>]?: Present<A[K]> & Value };
  /** Fields that must equal one of the values given. */
  readonly in?: {
    readonly [K in OptionalFieldsOf<A, Value>]?: ReadonlyArray<Present<A[K]> & Value>;
  };
  /** Fields that must lie within the bounds given. */
  readonly range?: {
    readonly [K in OptionalFieldsOf<A, Ordered>]?: Range<Present<A[K]> & Ordered>;
  };
  /**
   * Conditions on an extensible entity's extension fields, each made by an
   * extension's `where` (`./Extension`).
   */
  readonly extensions?: A extends { readonly extensions: Extension.Extensions }
    ? ReadonlyArray<Extension.Condition>
    : never;
  /** A text search hint over the repository's searchable fields. */
  readonly search?: string;
  /** Which archived entities to see: `"exclude"` by default. */
  readonly archived?: Archived;
  /** The sort keys, before the id that breaks every tie. */
  readonly sort?: ReadonlyArray<Sort<A>>;
}

/** What a repository tells the interpreter about its entity. */
export interface Options<A> {
  /** The string fields `search` matches against; none by default. */
  readonly searchable?: ReadonlyArray<FieldsOf<A, string>>;
}

/** The path the archive time is filtered by, on an entity and in {@link lower}'s expression. */
export const archivedAtField = "audit.archivedAt";

/** Matches nothing. */
const nothing: ExtQuery.Expr = ExtQuery.or();

/** Every present `[field, condition]` of a per-field condition (an `undefined` one imposes nothing). */
const conditions = <C>(
  record: Readonly<Partial<Record<string, C>>>,
): ReadonlyArray<readonly [string, C]> =>
  Array.filterMap(Record.toEntries(record), ([field, condition]) =>
    // A key may be present and undefined for a caller outside this workspace's
    // `exactOptionalPropertyTypes`.
    Predicate.isUndefined(condition)
      ? Result.failVoid
      : Result.succeed<readonly [string, C]>([field, condition]),
  );

const comparison = (
  field: string,
  op: ExtQuery.CompareOp,
  value: Value | string,
): ExtQuery.Expr => ({ _tag: "Compare", field, op, value });

const present = (field: string): ExtQuery.Expr => ({ _tag: "Present", field });

/** The bounds of a range, by name. */
const bounds = ["gt", "gte", "lt", "lte"] as const;

/** The bounds a range gives, with the values they compare to. */
const boundsOf = (range: Range<Value>) =>
  Array.filterMap(bounds, (op) =>
    Result.fromOption(
      Option.map(Option.fromNullishOr(range[op]), (value) => ({ op, value })),
      () => undefined,
    ),
  );

const archivedFilter: Record.ReadonlyRecord<Archived, ExtQuery.Expr> = {
  exclude: ExtQuery.not(present(archivedAtField)),
  include: ExtQuery.all,
  only: present(archivedAtField),
};

const searchFilter = (search: string, fields: ReadonlyArray<string>): ExtQuery.Expr => {
  const value = search.trim().toLowerCase();
  return String.isEmpty(value)
    ? ExtQuery.all
    : ExtQuery.or(
        ...Array.map(fields, (field): ExtQuery.Expr => ({
          _tag: "Text",
          field,
          op: "contains",
          value,
        })),
      );
};

/** One sort key of a position: the rows after its value in the key's direction, and those equal to it. */
const keyset = (field: string, direction: Direction, key: Option.Option<Value>) =>
  Option.match(key, {
    // A missing value sorts first.
    onNone: () => ({
      after: direction === "asc" ? present(field) : nothing,
      equal: ExtQuery.not(present(field)),
    }),
    onSome: (value) => ({
      after:
        direction === "asc"
          ? comparison(field, "gt", value)
          : ExtQuery.or(comparison(field, "lt", value), ExtQuery.not(present(field))),
      // Ties of the order, not equality: a store may order by less than it compares.
      equal: ExtQuery.and(comparison(field, "gte", value), comparison(field, "lte", value)),
    }),
  });

/** The rows strictly after a position: `k1 > ? OR (k1 = ? AND k2 > ?) OR … OR (… AND id > ?)`. */
const afterFilter = <A>(query: Query<A>, position: Page.Position): ExtQuery.Expr => {
  const keys = Array.map(query.sort ?? [], ({ field, direction }, index) =>
    keyset(field, direction ?? "asc", Option.flatten(Array.get(position.keys, index))),
  );
  const terms = Array.append(
    Array.map(keys, ({ after }) => after),
    comparison("id", "gt", position.id),
  );
  return ExtQuery.or(
    ...Array.map(terms, (term, index) =>
      ExtQuery.and(...Array.map(Array.take(keys, index), ({ equal }) => equal), term),
    ),
  );
};

/**
 * A query as an effect-ext `Query`: one filter expression over the entity's
 * field names (the archive state under {@link archivedAtField}, the rows
 * after `position` as a predicate) and the sort keys with the id last. Every
 * implementation evaluates this: {@link run} in memory, a SQL layer compiled
 * to a `WHERE` and an `ORDER BY`. A `Text` test's value is lower-case, to
 * match case-insensitively. It leaves out the query's `extensions`, which
 * an implementation applies itself ({@link Extension.matches}).
 *
 * @example
 * ```ts
 * import * as Query from "@thomasfosterau/effect-biz/Query";
 *
 * const lowered = Query.lower<{ readonly name: string }>({ eq: { name: "Ava" }, archived: "include" });
 * console.log(lowered.filter); // { _tag: "Compare", field: "name", op: "eq", value: "Ava" }
 * ```
 */
export const lower = <A>(
  query: Query<A>,
  options: { readonly searchable?: ReadonlyArray<string> } = {},
  position: Option.Option<Page.Position> = Option.none(),
): ExtQuery.Query<unknown> => ({
  filter: ExtQuery.and(
    archivedFilter[query.archived ?? "exclude"],
    ...Array.map(conditions<Value>(query.eq ?? {}), ([field, value]) =>
      comparison(field, "eq", value),
    ),
    ...Array.map(
      conditions<ReadonlyArray<Value>>(query.in ?? {}),
      ([field, values]): ExtQuery.Expr => ({ _tag: "In", field, values }),
    ),
    ...Array.flatMap(conditions<Range<Value>>(query.range ?? {}), ([field, range]) =>
      Array.map(boundsOf(range), ({ op, value }) => comparison(field, op, value)),
    ),
    searchFilter(query.search ?? "", options.searchable ?? []),
    ...Option.toArray(Option.map(position, (at) => afterFilter(query, at))),
  ),
  sort: Array.append(
    Array.map(query.sort ?? [], ({ field, direction }) => ({
      field,
      direction: direction ?? "asc",
    })),
    { field: "id", direction: "asc" as const },
  ),
  offset: 0,
  limit: Option.none(),
});

/** A field a query names, where it names it, and the values it compares the field to. */
export interface Reference {
  /** The field. */
  readonly field: string;
  /** Its path in the query, for a `ValidationError`. */
  readonly path: ReadonlyArray<string | number>;
  /** The values the query compares it to there. */
  readonly values: ReadonlyArray<Value>;
}

/**
 * Every field a query filters or sorts by, so an implementation with an
 * allow-list can check each, and its values, before running {@link lower}.
 */
export const references = <A>(query: Query<A>): ReadonlyArray<Reference> => [
  ...Array.map(query.sort ?? [], ({ field }, index) => ({
    field,
    path: ["sort", index, "field"],
    values: [],
  })),
  ...Array.map(conditions<Value>(query.eq ?? {}), ([field, value]) => ({
    field,
    path: ["eq", field],
    values: [value],
  })),
  ...Array.map(conditions<ReadonlyArray<Value>>(query.in ?? {}), ([field, values]) => ({
    field,
    path: ["in", field],
    values,
  })),
  ...Array.flatMap(conditions<Range<Value>>(query.range ?? {}), ([field, range]) => [
    { field, path: ["range", field], values: [] },
    ...Array.map(boundsOf(range), ({ op, value }) => ({
      field,
      path: ["range", field, op],
      values: [value],
    })),
  ]),
];

/** The fingerprint of a query's sort, which its cursors carry: `"name:asc,createdOn:desc"`. */
export const sortKey = <A>(query: Query<A>): string =>
  Array.map(query.sort ?? [], (sort) => `${sort.field}:${sort.direction ?? "asc"}`).join(",");

/** The position a request continues after, decoded against the query's sort. */
export const positionOf = <A>(
  query: Query<A>,
  request: Page.Request,
): Result.Result<Option.Option<Page.Position>, BizError.ValidationError> =>
  request.cursor === undefined
    ? Result.succeed(Option.none())
    : Result.map(Page.decodeCursor(request.cursor, sortKey(query)), Option.some);

/** What a field holds, when it holds a {@link Value}. */
const valueOf = flow(
  Match.type<unknown>().pipe(
    Match.withReturnType<Option.Option<unknown>>(),
    Match.when(Option.isOption, (held): Option.Option<unknown> => held),
    Match.orElse(Option.some),
  ),
  Option.filter(Page.isKey),
);

/** A field's value, when it has a {@link Value}. */
const fieldValue = (entity: Audit.Audited, field: string): Option.Option<Value> =>
  Predicate.hasProperty(entity, field) ? valueOf(entity[field]) : Option.none();

/**
 * One page of rows already filtered and in the query's order, given one row
 * more than `limit` when another page follows: at most `limit` items, and
 * the cursor after the last. Every implementation pages through this, so
 * their cursors are interchangeable.
 */
export const pageOf = <A extends Audit.Audited>(
  query: Query<A>,
  limit: number,
  rows: ReadonlyArray<A>,
): Page.Page<A> => {
  const items = Array.take(rows, limit);
  const nextCursor =
    rows.length > limit
      ? Option.map(Array.last(items), (last) =>
          Page.encodeCursor({
            sort: sortKey(query),
            keys: Array.map(query.sort ?? [], (sort) => fieldValue(last, sort.field)),
            id: last.id,
          }),
        )
      : Option.none();
  return { items, nextCursor };
};

/** An entity as effect-ext evaluates {@link comparable}'s expressions on it. */
interface Row<A> {
  readonly entity: A;
  /** Each field's sort key. */
  readonly key: Readonly<Record<string, string>>;
  /** Each text field, in lower case. */
  readonly text: Readonly<Record<string, string>>;
  /** Whether it is archived, as a value that is present or not. */
  readonly archived: Option.Option<true>;
}

const rowOf = <A extends Audit.Audited>(entity: A): Row<A> => ({
  entity,
  key: Record.filterMap({ ...entity }, (held) =>
    Result.fromOption(Option.map(valueOf(held), SortKey.of), () => undefined),
  ),
  text: Record.filterMap({ ...entity }, (value) =>
    Predicate.isString(value) ? Result.succeed(value.toLowerCase()) : Result.failVoid,
  ),
  archived: Audit.isArchived(entity) ? Option.some(true) : Option.none(),
});

const keyField = (field: string): string =>
  field === archivedAtField ? "archived" : `key.${field}`;

/**
 * An expression of {@link lower} over {@link Row}s. effect-ext orders no
 * decimals and no values of different kinds, so each value is compared by
 * its sort key, a string that orders as the value does.
 */
const comparable = (expr: ExtQuery.Expr): ExtQuery.Expr =>
  Match.valueTags(expr, {
    All: (node): ExtQuery.Expr => node,
    Exists: (node) => node,
    Compare: (node) => ({
      ...node,
      field: keyField(node.field),
      value: SortKey.ofUnknown(node.value),
    }),
    In: (node) => ({
      ...node,
      field: keyField(node.field),
      values: Array.map(node.values, SortKey.ofUnknown),
    }),
    Text: (node) => ({ ...node, field: `text.${node.field}` }),
    Present: (node) => ({ ...node, field: keyField(node.field) }),
    And: (node) => ({ ...node, filters: Array.map(node.filters, comparable) }),
    Or: (node) => ({ ...node, filters: Array.map(node.filters, comparable) }),
    Not: (node) => ({ ...node, filter: comparable(node.filter) }),
  });

const isExtensions = Schema.is(Extension.Extensions);

/** The entities an effect-ext query of {@link lower} selects, run by effect-ext. */
const evaluate = <A extends Audit.Audited>(
  rows: Iterable<A>,
  query: ExtQuery.Query<unknown>,
): ReadonlyArray<A> =>
  Array.map(
    ExtQuery.run(Array.map(Array.fromIterable(rows), rowOf))({
      filter: comparable(query.filter),
      sort: Array.map(query.sort, ({ field, direction }) => ({
        field: keyField(field),
        direction,
      })),
      offset: query.offset,
      limit: query.limit,
    }),
    ({ entity }) => entity,
  );

/** The rows whose extension fields meet the query's conditions. */
const withExtensions = <A extends Audit.Audited>(
  rows: Iterable<A>,
  { extensions = [] }: { readonly extensions?: ReadonlyArray<Extension.Condition> },
): Iterable<A> =>
  Array.isReadonlyArrayNonEmpty(extensions)
    ? Array.filter(
        Array.fromIterable(rows),
        (row) =>
          Predicate.hasProperty(row, "extensions") &&
          isExtensions(row.extensions) &&
          Extension.matches(row.extensions, extensions),
      )
    : rows;

/** Every entity of `rows` that matches the query, in its order, unpaged. */
export const select = <A extends Audit.Audited>(
  rows: Iterable<A>,
  query: Query<A>,
  options: Options<A> = {},
): ReadonlyArray<A> => evaluate(withExtensions(rows, query), lower(query, options));

/**
 * Runs a query over a tenant's rows: filters, sorts and returns the page the
 * request asks for. Pure, so an in-memory repository runs it inside its
 * read; a malformed cursor or limit is a `ValidationError`.
 *
 * @example
 * ```ts
 * import { DateTime, Option, Result } from "effect";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Query from "@thomasfosterau/effect-biz/Query";
 *
 * const audit = new Audit.AuditFields({
 *   createdAt: DateTime.makeUnsafe(0),
 *   createdBy: "importer",
 *   updatedAt: DateTime.makeUnsafe(0),
 *   updatedBy: "importer",
 *   version: 1,
 *   archivedAt: Option.none(),
 * });
 * const rows = [
 *   { id: "00000000-0000-7000-8000-000000000001", name: "Bolt", audit },
 *   { id: "00000000-0000-7000-8000-000000000002", name: "Anchor", audit },
 *   { id: "00000000-0000-7000-8000-000000000003", name: "Cable", audit },
 * ];
 *
 * const page = Query.run(rows, { sort: [{ field: "name" }] }, { limit: 2 });
 * if (Result.isSuccess(page)) {
 *   console.log(page.success.items.map((row) => row.name)); // ["Anchor", "Bolt"]
 *   console.log(Option.isSome(page.success.nextCursor)); // true
 * }
 * ```
 */
export const run = <A extends Audit.Audited>(
  rows: Iterable<A>,
  query: Query<A>,
  request: Page.Request = {},
  options: Options<A> = {},
): Result.Result<Page.Page<A>, BizError.ValidationError> =>
  Result.flatMap(Page.limitOf(request), (limit) =>
    Result.map(positionOf(query, request), (after) =>
      pageOf(
        query,
        limit,
        evaluate(
          withExtensions(rows, query),
          ExtQuery.take(lower(query, options, after), limit + 1),
        ),
      ),
    ),
  );
