/** What the documents of a module show on a party's timeline, read from the documents themselves. */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Column from "../sql/Column.js";
import * as Dialect from "../sql/Dialect.js";
import * as SqlFailure from "../sql/internal/sqlFailure.js";
import type * as Tables from "../Tables.js";

/** When a document last changed, and its id. */
interface Place {
  readonly id: string;
  readonly updatedAt: DateTime.Utc;
}

/** Some of a party's documents, those that changed last first. */
export interface Latest<A> {
  readonly documents: ReadonlyArray<A>;
  /** The last of them, if there may be more after it. */
  readonly last: Option.Option<Place>;
}

/** Reads the documents that {@link source} makes entries of. */
export type Reader<A> = (
  request: Pick<TimelineSource.Request, "partyIds" | "limit"> & {
    readonly at: Query.Range<DateTime.Utc>;
  },
  after: Option.Option<Place>,
) => Effect.Effect<Latest<A>, BizError.Unavailable, Tenancy.TenantContext>;

/** A time as a column of the dialect holds it. */
const encoder = (dialect: Dialect.Name) => Schema.encodeSync(Column.make(dialect).timestamp);

/**
 * Reads a party's documents by when they last changed. Nothing that happened
 * to a document is later than that, nor earlier than it was made, so a
 * timeline need not read all of them.
 */
export const latest = Effect.fnUntraced(function* <A extends Audit.Audited>(
  table: Tables.EntityTable,
  repository: Pick<Repository.Port<A, A["id"]>, "getMany">,
  Id: Schema.Codec<A["id"], string>,
  ofParties: (ids: ReadonlyArray<string>) => Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const Rows = Schema.Array(
    Schema.Struct({ id: Id, updated_at: Column.make(dialect.name).timestamp }),
  );
  const encode = encoder(dialect.name);
  const bounded = (condition: (at: Date | string) => Statement.Fragment, bound?: DateTime.Utc) =>
    bound === undefined ? [] : [condition(encode(bound))];

  const read: Reader<A> = ({ partyIds, at, limit }, after) =>
    Effect.gen(function* () {
      const tenantId = yield* Tenancy.currentTenant;
      const size = Math.min(Math.max(limit, Page.defaultLimit), Page.maxLimit);
      const conditions = [
        sql`tenant_id = ${tenantId}`,
        sql`archived_at IS NULL`,
        ofParties(partyIds),
        ...bounded((bound) => sql`created_at < ${bound}`, at.lt),
        ...bounded((bound) => sql`created_at <= ${bound}`, at.lte),
        ...bounded((bound) => sql`updated_at > ${bound}`, at.gt),
        ...bounded((bound) => sql`updated_at >= ${bound}`, at.gte),
        ...Option.toArray(
          Option.map(
            after,
            ({ id, updatedAt }) => sql`(updated_at, id) < (${encode(updatedAt)}, ${id})`,
          ),
        ),
      ];
      const rows =
        yield* sql`SELECT id, updated_at FROM ${sql(Table.qualifiedName(table))} WHERE ${sql.and(conditions)} ORDER BY updated_at DESC, id DESC LIMIT ${size}`.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Rows)),
          Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
        );

      return {
        documents: yield* repository.getMany(Array.map(rows, ({ id }) => id)),
        last: Option.map(
          Option.filter(Array.last(rows), () => rows.length === size),
          ({ id, updated_at: updatedAt }) => ({ id, updatedAt }),
        ),
      };
    });
  return read;
});

/** What a request asks for of some entries, whichever party each is of. */
const asked = (
  name: string,
  request: TimelineSource.Request,
  entries: ReadonlyArray<TimelineSource.TimelineEntry>,
) =>
  TimelineSource.fromEntries(name, () => Effect.succeed(entries)).read({
    ...request,
    partyIds: Array.of(Array.headNonEmpty(request.partyIds)),
  });

/** What a source reads of one kind of document: at least all that it is asked for. */
export type Part = (
  name: string,
  request: TimelineSource.Request,
) => ReturnType<TimelineSource.TimelineSource["read"]>;

/** Reads the entries of one kind of document, until no document left can have a later one than those found. */
export const part =
  <A>(
    read: Reader<A>,
    entriesOf: (document: A) => ReadonlyArray<TimelineSource.TimelineEntry>,
  ): Part =>
  (name, request) => {
    const from = (
      found: ReadonlyArray<TimelineSource.TimelineEntry>,
      after: Option.Option<Place>,
    ): ReturnType<Part> =>
      Effect.gen(function* () {
        const { documents, last } = yield* read({ ...request, at: request.at ?? {} }, after);
        const entries = yield* asked(name, request, [
          ...found,
          ...Array.flatMap(documents, entriesOf),
        ]);
        const isSettled = Option.exists(
          Option.all([Array.get(entries, request.limit - 1), last]),
          ([entry, { updatedAt }]) => DateTime.isGreaterThan(entry.at, updatedAt),
        );

        return isSettled || Option.isNone(last) ? entries : yield* from(entries, last);
      });
    return from([], Option.none());
  };

/** A source of what some kinds of documents show. */
export const source = (
  name: string,
  parts: ReadonlyArray<Part>,
): TimelineSource.TimelineSource => ({
  name,
  read: (request) =>
    Effect.flatMap(
      Effect.forEach(parts, (read) => read(name, request), { concurrency: 1 }),
      (found) => asked(name, request, Array.flatten(found)),
    ),
});

/** Something that happened to a document. */
export interface Happening {
  /** What tells it from the document's others. It never changes. */
  readonly key: string;
  /** What happened: `"confirmed"`. */
  readonly what: string;
  /** When. */
  readonly at: DateTime.Utc;
}

/** When something was done to a document, if it was. */
export const marked = (
  what: string,
  mark: Option.Option<{ readonly at: DateTime.Utc }>,
): ReadonlyArray<Happening> =>
  Option.toArray(Option.map(mark, ({ at }) => ({ key: what, what, at })));

/** The entries of a document: its number, what happened and a link to it, and nothing else that it says. */
export const entriesOf = (
  {
    type,
    title,
    entity,
  }: {
    /** What an entry's type begins with: `"sales.order"`. */
    readonly type: string;
    /** What the document is called: `"Order"`. */
    readonly title: string;
    /** The kind of record that it is. */
    readonly entity: string;
  },
  { id, number }: { readonly id: string; readonly number: string },
  happenings: ReadonlyArray<Happening>,
): ReadonlyArray<TimelineSource.TimelineEntry> =>
  Array.map(
    happenings,
    ({ key, what, at }) =>
      new TimelineSource.TimelineEntry({
        id: `${id}.${key}`,
        type: `${type}-${what}`,
        at,
        title: `${title} ${number} ${what}`,
        detail: Option.none(),
        record: Option.some({ type: entity, id }),
      }),
  );
