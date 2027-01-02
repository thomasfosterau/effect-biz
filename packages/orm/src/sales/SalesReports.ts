/**
 * The reports of sales, kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the store of
 * `@thomasfosterau/effect-biz/sales/SalesReports`.
 *
 * It is apart from `./Sales`, as only a host that serves reports needs it.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "../Migrations.js";
import * as Reports from "../Reports.js";
import * as Tables from "../Tables.js";

const bookings = Tables.make((tables) =>
  Reports.declare(tables, "sales_bookings", SalesReports.Bookings, [
    ["day"],
    ["customerId", "day"],
    ["variantId", "day"],
  ]),
);

/** The tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Migrations.make({
  name: "sales-reports",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_bookings",
      declared: Effect.map(bookings, ({ table, indexes }) => [table, ...indexes]),
    },
  ],
});

/**
 * What keeps the facts, over the tables of {@link module}. Give the host's
 * dispatcher `SalesReports.projectBookings`, and run
 * `SalesReports.rebuildBookings` once for each company that has orders.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
 * import * as SqlSalesReports from "@thomasfosterau/effect-biz-orm/sales/SalesReports";
 *
 * export const reports = SalesReports.layer.pipe(Layer.provideMerge(SqlSalesReports.layer));
 *
 * console.log(SqlSalesReports.module.name); // "sales-reports"
 * ```
 */
export const layer: Layer.Layer<
  SalesReports.SalesReportStore,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  SalesReports.SalesReportStore,
  Effect.map(Effect.flatMap(bookings, Reports.make), (store) => ({ bookings: store })),
);
