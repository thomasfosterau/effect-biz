/**
 * The columns effect-biz's tables are declared with: effect-orm column
 * builders whose codecs are core's, so a decimal, an instant or a JSON value
 * is stored on each dialect as core's own repositories store it.
 *
 * effect-orm's portable columns are not enough here: its `numeric` is a
 * double on SQLite, and its `timestamp` epoch milliseconds.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as CoreColumn from "@thomasfosterau/effect-biz/sql/Column";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as OrmColumn from "@thomasfosterau/effect-orm/Column";
import type * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/**
 * A 64-bit integer as its text, which every driver binds: D1 takes no
 * `bigint`, and a `number` is exact to 2^53 alone. Read as text too
 * (`readAs`), but a driver that returns an integer is understood.
 */
const WholeNumber = Schema.Union([Schema.String, Schema.BigInt, Schema.Int]).pipe(
  Schema.decodeTo(
    Schema.BigInt,
    SchemaTransformation.transform({
      decode: (stored) => BigInt(stored),
      encode: (value) => value.toString(),
    }),
  ),
);

/** The column builders of one dialect. Each is `NOT NULL` until `.nullable()`, which makes it an `Option`. */
export interface Columns {
  /** The dialect they are for. */
  readonly dialect: Dialect.Info;
  /** A UUID: `uuid` on Postgres, `text` elsewhere. */
  readonly id: <A extends string>(
    schema: Schema.Codec<A, string>,
  ) => OrmColumn.ColumnBuilder<Schema.Codec<A, string>>;
  /** Text, or anything that is encoded as text, such as a status or a calendar date. */
  readonly text: <A>(
    schema: Schema.Codec<A, string>,
  ) => OrmColumn.ColumnBuilder<Schema.Codec<A, string>>;
  /** An `integer`, for a count or a version: never for an amount. */
  readonly integer: <A>(
    schema: Schema.Codec<A, number>,
  ) => OrmColumn.ColumnBuilder<Schema.Codec<A, number>>;
  /** A 64-bit integer, such as an amount in minor units, which every dialect sums exactly. */
  readonly wholeNumber: () => OrmColumn.ColumnBuilder<
    Schema.Codec<bigint, string | bigint | number>
  >;
  /** An exact decimal: `numeric` on Postgres, `text` elsewhere, where SQL can't sum it exactly. */
  readonly decimal: () => OrmColumn.ColumnBuilder<Schema.Codec<BigDecimal.BigDecimal, string>>;
  /** A double-precision float: never for an amount. */
  readonly float: () => OrmColumn.ColumnBuilder<Schema.Codec<number, number>>;
  /** An instant: `timestamptz` on Postgres, ISO-8601 `text` elsewhere. */
  readonly timestamp: () => OrmColumn.ColumnBuilder<Schema.Codec<DateTime.Utc, Date | string>>;
  /** A boolean: 0 or 1 but for Postgres. */
  readonly boolean: () => OrmColumn.ColumnBuilder<Schema.Codec<boolean, boolean | number>>;
  /** A JSON value of a schema: `jsonb` on Postgres, `text` elsewhere. */
  readonly json: <A, I>(
    schema: Schema.Codec<A, I>,
  ) => OrmColumn.ColumnBuilder<Schema.Codec<A, Schema.Json>>;
}

/**
 * The column builders of a dialect.
 *
 * @example
 * ```ts
 * import * as Columns from "@thomasfosterau/effect-biz-orm/Columns";
 *
 * console.log(Columns.make("postgres").decimal().config.sqlType); // "numeric"
 * console.log(Columns.make("d1").decimal().config.sqlType); // "text"
 * ```
 */
export const make = (name: Dialect.Name): Columns => {
  const dialect = Dialect.info(name);
  const codecs = CoreColumn.make(name);
  return {
    dialect,
    id: (schema) => OrmColumn.custom(dialect.idType, schema),
    text: (schema) => OrmColumn.custom("text", schema),
    integer: (schema) => OrmColumn.custom("integer", schema),
    wholeNumber: () => OrmColumn.custom("bigint", WholeNumber, { readAs: "text" }),
    decimal: () => OrmColumn.custom(dialect.decimalType, codecs.decimal),
    float: () => OrmColumn.custom("double precision", Schema.Finite),
    timestamp: () => OrmColumn.custom(dialect.timestampType, codecs.timestamp),
    boolean: () => OrmColumn.custom(dialect.booleanType, codecs.boolean),
    json: (schema) => OrmColumn.custom(dialect.jsonType, codecs.json(schema)),
  };
};
