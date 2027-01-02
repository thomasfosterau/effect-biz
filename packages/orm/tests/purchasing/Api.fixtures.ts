import { hostOver } from "../../../core/tests/purchasing/Api.fixtures.ts";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import * as Layer from "effect/Layer";
import { servicesOver } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

export { clients, signIn, user } from "../../../core/tests/purchasing/Api.fixtures.ts";

/** Purchasing over both surfaces, on SQLite. */
export const host = hostOver(
  PurchaseOrderDocuments.layer.pipe(
    Layer.provide(Layer.merge(Document.layerUnbranded, PurchaseOrderDocuments.layerNoPlaces)),
    Layer.provideMerge(servicesOver(storesIn(sqlite.database))),
  ),
);
