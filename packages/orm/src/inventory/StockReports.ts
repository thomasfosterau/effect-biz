/**
 * The reports of inventory, kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the store of
 * `@thomasfosterau/effect-biz/inventory/StockReports`.
 *
 * It is apart from `./Inventory`, as only a host that serves reports needs
 * it.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "../Migrations.js";
import * as Reports from "../Reports.js";
import * as Tables from "../Tables.js";

const movements = Tables.make((tables) =>
  Reports.declare(tables, "inventory_stock_movements", StockReports.Movements, [
    ["day"],
    ["variantId", "day"],
  ]),
);

/** The tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Migrations.make({
  name: "inventory-reports",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_stock_movements",
      declared: Effect.map(movements, ({ table, indexes }) => [table, ...indexes]),
    },
  ],
});

/**
 * What keeps the facts, over the tables of {@link module}. Give the host's
 * dispatcher `StockReports.projectMovements`, and run
 * `StockReports.rebuildMovements` once for each company that has stock.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
 * import * as SqlStockReports from "@thomasfosterau/effect-biz-orm/inventory/StockReports";
 *
 * export const reports = StockReports.layer.pipe(Layer.provideMerge(SqlStockReports.layer));
 *
 * console.log(SqlStockReports.module.name); // "inventory-reports"
 * ```
 */
export const layer: Layer.Layer<
  StockReports.StockReportStore,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  StockReports.StockReportStore,
  Effect.map(Effect.flatMap(movements, Reports.make), (store) => ({ movements: store })),
);
