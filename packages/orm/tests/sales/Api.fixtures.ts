import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as Layer from "effect/Layer";
import { hostOver } from "../../../core/tests/sales/Api.fixtures.ts";
import * as SqlSalesReports from "../../src/sales/SalesReports.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, sendRpc, signIn, user } from "../../../core/tests/sales/Api.fixtures.ts";

/** Sales over both surfaces, on SQLite. */
export const host = hostOver(
  SalesReports.layer.pipe(
    Layer.provideMerge(SqlSalesReports.layer),
    Layer.provideMerge(
      servicesOver(storesIn(sqlite.database, [SqlSalesReports.module]), [SalesReports.actions]),
    ),
  ),
);
