/**
 * What the tables of notes and attachments share: each row is on a record of
 * any kind, and is listed by it.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type * as Column from "../Column.js";
import * as Dialect from "../Dialect.js";

/** The columns that say which record a row is on, and whether it was erased. */
export const fields = (columns: Column.Columns) => ({
  entityKind: Schema.NonEmptyString,
  entityId: Schema.NonEmptyString,
  erased: columns.boolean,
});

/** What the rows are listed by. */
export const filterable = { entityKind: "text", entityId: "text", erased: "boolean" } as const;

/** Creates a table of rows on records, with `own` columns, and the index they are listed by. */
export const createTable = Effect.fnUntraced(function* (table: string, own: Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;

  const id = sql.literal(dialect.idType);
  const timestamp = sql.literal(dialect.timestampType);
  // Postgres puts an index in its table's schema, and refuses one named there.
  const base = dialect.name === "postgres" ? table.slice(table.lastIndexOf(".") + 1) : table;
  return [
    sql`CREATE TABLE ${sql(table)} (
      id ${id} PRIMARY KEY,
      tenant_id ${id} NOT NULL,
      entity_kind text NOT NULL,
      entity_id text NOT NULL,
      ${own},
      erased ${sql.literal(dialect.booleanType)} NOT NULL,
      version integer NOT NULL,
      created_at ${timestamp} NOT NULL,
      created_by text NOT NULL,
      updated_at ${timestamp} NOT NULL,
      updated_by text NOT NULL,
      archived_at ${timestamp}
    )`,
    sql`CREATE INDEX ${sql(`${base}_entity_idx`)} ON ${sql(table)} (tenant_id, entity_kind, entity_id, id)`,
  ];
});
