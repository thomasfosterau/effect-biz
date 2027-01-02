/** What an entity is found by that no column of its row holds, as rows of a table of their own. */

import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlRepository from "@thomasfosterau/effect-biz/sql/SqlRepository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** One thing an entity is found by. */
export interface Lookup<Kind extends string = string> {
  readonly kind: Kind;
  /** What the value is one of, such as an identifier's scheme; empty for a kind that has no such thing. */
  readonly qualifier: string;
  readonly value: string;
}

/** Whether two lookups are of the same thing. */
export const isSame = (left: Lookup, right: Lookup): boolean =>
  left.kind === right.kind && left.qualifier === right.qualifier && left.value === right.value;

/** The text a query searches for, unless it is blank. */
export const searchOf = ({ search }: { readonly search?: string }): Option.Option<string> =>
  Option.filter(
    Option.map(Option.fromUndefinedOr(search), (text) => text.trim().toLowerCase()),
    (text) => text !== "",
  );

const toJson = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ kind: Schema.String, qualifier: Schema.String, value: Schema.String }),
    ),
  ),
);

/** Text as a `LIKE` pattern matches it literally. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/**
 * Writes an entity's lookups anew with its row, and reads them as conditions
 * on it. `owner` is the column of the entity's id, and a kind is the module's
 * own word for it, never a caller's.
 */
export const make = Effect.fnUntraced(function* (on: Table.AnyTable, owner: string) {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const table = sql(Table.qualifiedName(on));
  const entityId = sql(owner);

  const isPostgres = dialect.name === "postgres";
  const id = sql.literal(dialect.idType);
  /** Lookups as rows, given as one parameter: D1 allows a statement 100. */
  const rows = (lookups: ReadonlyArray<Lookup>) => {
    const json = toJson(lookups);
    return isPostgres
      ? sql`SELECT kind, qualifier, value FROM jsonb_to_recordset(CAST(${json} AS jsonb)) AS entry (kind text, qualifier text, value text)`
      : sql`SELECT json_extract(value, '$.kind') AS kind, json_extract(value, '$.qualifier') AS qualifier, json_extract(value, '$.value') AS value FROM json_each(${json})`;
  };
  // A kind is written out, for Postgres to see which index serves it.
  const ofKind = (kind: string) => sql`kind = ${sql.literal(`'${kind}'`)}`;
  const entitiesWith = (tenantId: Tenancy.TenantId, condition: Statement.Fragment) =>
    sql`id IN (SELECT ${entityId} FROM ${table} WHERE tenant_id = ${tenantId} AND ${condition})`;
  return {
    write: (
      ownerId: string,
      tenantId: Tenancy.TenantId,
      lookups: ReadonlyArray<Lookup>,
    ): ReadonlyArray<SqlRepository.Alongside> => [
      {
        statement: sql`DELETE FROM ${table} WHERE tenant_id = ${tenantId} AND ${entityId} = ${ownerId}`,
      },
      {
        // Fewer rows when another entity has one that is to be unique. SQLite needs the
        // `WHERE` to tell the `ON CONFLICT` from a join's `ON`.
        statement: sql`INSERT INTO ${table} (tenant_id, ${entityId}, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${ownerId} AS ${id}), entry.kind, entry.qualifier, entry.value FROM (${rows(lookups)}) AS entry WHERE true ON CONFLICT DO NOTHING RETURNING ${entityId}`,
        rows: Array.length(lookups),
      },
    ],
    /** Entities with any of these lookups, which are all of one kind. */
    withAny: (tenantId: Tenancy.TenantId, lookups: ReadonlyArray<Lookup>) =>
      entitiesWith(
        tenantId,
        Option.match(Array.head(lookups), {
          onNone: () => sql.literal("1 = 0"),
          onSome: ({ kind }) =>
            sql`${ofKind(kind)} AND (value, qualifier) IN (SELECT value, qualifier FROM (${rows(lookups)}) AS wanted)`,
        }),
      ),
    /** Entities with this text, in lower case, in a lookup of a kind. */
    containing: (tenantId: Tenancy.TenantId, kind: string, text: string) =>
      entitiesWith(
        tenantId,
        isPostgres
          ? sql`${ofKind(kind)} AND value LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`
          : sql`${ofKind(kind)} AND instr(value, ${text}) > 0`,
      ),
  };
});
