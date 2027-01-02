/** Conditions that a `Query` does not have, for the repositories of the domain modules. */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Dialect from "../Dialect.js";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** A condition that may not be given, as SQL. */
export const when = (
  ids: Option.Option<ReadonlyArray<string>>,
  condition: (ids: ReadonlyArray<string>) => Statement.Fragment,
) => Option.toArray(Option.map(ids, condition));

/** The conditions that a `Query` does not have, over the current database. */
export const conditions = Effect.map(
  Effect.all([SqlClient.SqlClient, Dialect.current], { concurrency: 1 }),
  ([sql, dialect]) => {
    const isPostgres = dialect.name === "postgres";
    const id = sql.literal(dialect.idType);

    /** Ids given as one parameter, as text: D1 allows a statement 100. */
    const given = (ids: ReadonlyArray<string>) =>
      isPostgres
        ? sql`(SELECT value FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
        : sql`(SELECT value FROM json_each(${toJson(ids)}))`;

    /** A member of a member of a JSON value. */
    const member = (value: Statement.Fragment, path: ReadonlyArray<string>) =>
      isPostgres
        ? sql`${value} #>> ${sql.literal(`'{${path.join(",")}}'`)}`
        : sql`json_extract(${value}, ${sql.literal(`'$.${path.join(".")}'`)})`;

    /** One of the ids in the JSON of a column. */
    const inside = (
      column: string,
      path: Parameters<typeof member>[1],
      ids: ReadonlyArray<string>,
    ) => sql`${member(sql`${sql(column)}`, path)} IN ${given(ids)}`;

    /** One of the ids in an item of the list in a column. */
    const insideAny = (
      column: string,
      paths: ReadonlyArray<ReadonlyArray<string>>,
      ids: ReadonlyArray<string>,
    ) =>
      sql`EXISTS (SELECT 1 FROM ${sql.literal(isPostgres ? "jsonb_array_elements" : "json_each")}(${sql(column)}) AS item WHERE ${sql.or(
        paths.map((path) => sql`${member(sql.literal("item.value"), path)} IN ${given(ids)}`),
      )})`;

    return {
      sql,
      inside,
      insideAny,
      /** A column with one of the ids. */
      among: (column: string, ids: ReadonlyArray<string>) =>
        isPostgres
          ? sql`${sql(column)} IN (SELECT CAST(value AS ${id}) FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
          : sql`${sql(column)} IN ${given(ids)}`,
      /** A column with one of some texts, such as a document's number. */
      amongTexts: (column: string, texts: ReadonlyArray<string>) =>
        sql`${sql(column)} IN ${given(texts)}`,
      /** A list of ids in a column with one of these. */
      listed: (column: string, ids: ReadonlyArray<string>) =>
        sql`EXISTS (SELECT 1 FROM ${sql.literal(isPostgres ? "jsonb_array_elements_text" : "json_each")}(${sql(column)}) AS item WHERE item.value IN ${given(ids)})`,
    };
  },
);
