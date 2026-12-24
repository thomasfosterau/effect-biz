/** What the migrations of a domain module are written with. */

import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Dialect from "../Dialect.js";
import * as Tables from "../Tables.js";

/** What the statements of a migration are written with, on the current dialect. */
export const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;
  const timestamp = sql.literal(dialect.timestampType);
  const id = sql.literal(dialect.idType);
  return {
    sql,
    prefix,
    id,
    json: sql.literal(dialect.jsonType),
    boolean: sql.literal(dialect.booleanType),
    decimal: sql.literal(dialect.decimalType),
    timestamp,
    /** The columns a table begins with when its rows have no status. */
    owner: sql`id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL`,
    /** The columns every table begins with. */
    key: sql`id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        status text NOT NULL`,
    /** The columns every table of an entity ends with. */
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
    /** No two documents of a company have one number. */
    unique: (table: string, name: string) =>
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}${name}_number_key`)} ON ${sql(table)} (tenant_id, company_id, document_number)`,
    /** Documents by a field of an extension. */
    extended: (table: string, name: string) =>
      dialect.name === "postgres"
        ? [
            sql`CREATE INDEX ${sql(`${prefix}${name}_extensions_idx`)} ON ${sql(table)} USING gin (extensions jsonb_path_ops)`,
          ]
        : [],
    /** Documents by a column that few of them have. */
    sparse: (table: string, name: string, column: string) =>
      sql`CREATE INDEX ${sql(`${prefix}${name}_${column}_idx`)} ON ${sql(table)} (tenant_id, ${sql(column)}) WHERE ${sql(column)} IS NOT NULL`,
  };
});
