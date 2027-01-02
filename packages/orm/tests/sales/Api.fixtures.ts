import * as Document from "@thomasfosterau/effect-biz/Document";
import * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";
import * as Layer from "effect/Layer";
import { hostOver } from "../../../core/tests/sales/Api.fixtures.ts";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, sendRpc, signIn, user } from "../../../core/tests/sales/Api.fixtures.ts";

/** Sales over both surfaces, on SQLite. */
export const host = hostOver(
  SalesDocuments.layer.pipe(
    Layer.provide(Document.layerUnbranded),
    Layer.provideMerge(servicesOver(storesIn(sqlite.database))),
  ),
);
