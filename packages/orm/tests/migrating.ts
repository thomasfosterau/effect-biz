import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as CoreTables from "@thomasfosterau/effect-biz/sql/Tables";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The SQL of each migration of a module. */
export const sqlOf = ({ migrations }: Migrator.Module) =>
  Effect.forEach(
    migrations,
    ({ statements }) =>
      Effect.map(
        statements,
        Array.map((statement) => statement.compile()[0]),
      ),
    { concurrency: 1 },
  );

/** A client to build statements with; what they say follows the dialect beside it. */
export const writing = (
  dialect: Dialect.Name,
  naming: Parameters<typeof CoreTables.layer>[0] = {},
) =>
  Layer.mergeAll(Dialect.layerAs(dialect), CoreTables.layer(naming)).pipe(
    Layer.provideMerge(Testing.layerSqlite),
  );
