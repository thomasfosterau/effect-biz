import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlStockReports from "../../src/inventory/StockReports.ts";
import { hostOver } from "../../../core/tests/inventory/Api.fixtures.ts";
import { money, servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, signIn, user } from "../../../core/tests/inventory/Api.fixtures.ts";

/** A post that carries anything for 12 dollars. */
const layerPost = Layer.succeed(
  Carriers.Carriers,
  Carriers.Carriers.of({
    quote: () =>
      Effect.succeed([
        { carrier: "post", service: "express", price: money("12"), arrivesOn: Option.none() },
      ]),
    createLabel: () =>
      Effect.succeed({ trackingNumber: "33ABC", packages: [], label: Option.none() }),
    track: () => Effect.succeed({ status: "in-transit", at: Option.none() }),
  }),
);

/** Inventory over both surfaces, on SQLite. */
export const host = hostOver(
  StockReports.layer.pipe(
    Layer.provideMerge(SqlStockReports.layer),
    Layer.provideMerge(
      servicesOver(storesIn(sqlite.database, [SqlStockReports.module]), layerPost, [
        StockReports.actions,
      ]),
    ),
  ),
);
