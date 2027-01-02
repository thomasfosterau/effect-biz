/**
 * What effect-biz calls its tables in the host's database: `effect_biz_` and
 * the table's own name by default, so they can live beside the host's.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** How a table's own name becomes its name in the database. */
export interface Naming {
  /** What every table name starts with. */
  readonly prefix: string;
  /** The Postgres schema the tables are in; the connection's `search_path` decides when it is `None`. */
  readonly schema: Option.Option<string>;
}

/** The {@link Naming} the migrator and every repository layer read: the prefix `effect_biz_`, unless {@link layer} sets it. */
export const Current: Context.Reference<Naming> = Context.Reference<Naming>(
  "@effect-biz/orm/sql/Tables/Current",
  { defaultValue: () => ({ prefix: "effect_biz_", schema: Option.none() }) },
);

/** The name in the database of the table effect-biz calls `table`: what `sql(name)` quotes. */
export const name = (table: string): Effect.Effect<string> =>
  Effect.map(Effect.service(Current), ({ prefix, schema }) =>
    Option.match(schema, {
      onNone: () => `${prefix}${table}`,
      onSome: (within) => `${within}.${prefix}${table}`,
    }),
  );

/**
 * Sets the table prefix, the Postgres schema, or both. The host creates the
 * schema. Provide the one layer to the migrator and to every repository
 * layer, and keep it once migrated: under another name the tables are not
 * found, and the migrator would create them again, empty.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/sql/Tables";
 *
 * console.log(Effect.runSync(Tables.name("outbox"))); // "effect_biz_outbox"
 *
 * const named = Tables.name("outbox").pipe(
 *   Effect.provide(Tables.layer({ schema: "erp", prefix: "" })),
 * );
 * console.log(Effect.runSync(named)); // "erp.outbox"
 * ```
 */
export const layer = (options: {
  readonly prefix?: string;
  readonly schema?: string;
}): Layer.Layer<never> =>
  Layer.effect(
    Current,
    Effect.map(Effect.service(Current), (current) => ({
      prefix: options.prefix ?? current.prefix,
      schema: Option.orElse(Option.fromUndefinedOr(options.schema), () => current.schema),
    })),
  );
