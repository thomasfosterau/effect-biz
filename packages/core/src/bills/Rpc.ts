/**
 * Supplier bills over `effect/rpc`: the same commands and queries as over
 * HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Document from "../purchasing/Document.js";
import * as Bill from "./Bill.js";
import * as Internal from "./internal/api.js";
import * as Settings from "./Settings.js";

const error = Api.Errors;

const success = Bill.Bill;

const id = Bill.BillId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** The commands and queries of `Bills` and `BillSettings`. */
export const BillRpcs = RpcGroup.make(
  Rpc.make("bill.create", { payload: Bill.CreateInput, success, error }),
  Rpc.make("bill.get", { payload: { id }, success, error }),
  Rpc.make("bill.list", { payload: Internal.SearchBills, success: Api.page(success), error }),
  Rpc.make("bill.update", { payload: { id, input: Bill.UpdateInput, version }, success, error }),
  Rpc.make("bill.submit", {
    payload: { id, comment: Schema.optionalKey(Document.Text), version },
    success,
    error,
  }),
  Rpc.make("bill.revise", { payload: { id, version }, success, error }),
  Rpc.make("bill.dispute", { payload: { id, reason: Document.Text, version }, success, error }),
  Rpc.make("bill.end-dispute", { payload: { id, version }, success, error }),
  Rpc.make("bill.void", {
    payload: { id, reason: Schema.optionalKey(Document.Text), version },
    success,
    error,
  }),
  Rpc.make("settings.get", { success: Schema.OptionFromNullOr(Settings.Settings), error }),
  Rpc.make("settings.configure", {
    payload: Settings.ConfigureInput,
    success: Settings.Settings,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("bills.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link BillRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as BillsRpc from "@thomasfosterau/effect-biz/bills/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(BillsRpc.BillRpcs).pipe(
 *   Layer.provide(BillsRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(BillsRpc.BillRpcs.requests.has("bills.bill.submit")); // true
 * ```
 */
export const layer = BillRpcs.toLayer({
  "bills.bill.create": (input) => Internal.withBills((bills) => bills.create(input)),
  "bills.bill.get": ({ id: at }) => Internal.withBills((bills) => bills.get(at)),
  "bills.bill.list": Internal.findBills,
  "bills.bill.update": ({ id: at, input, version: read }) =>
    Internal.withBills((bills) => bills.update(at, input, read)),
  "bills.bill.submit": ({ id: at, comment, version: read }) =>
    Internal.withBills((bills) => bills.submit(at, comment, read)),
  "bills.bill.revise": ({ id: at, version: read }) =>
    Internal.withBills((bills) => bills.revise(at, read)),
  "bills.bill.dispute": ({ id: at, reason, version: read }) =>
    Internal.withBills((bills) => bills.dispute(at, reason, read)),
  "bills.bill.end-dispute": ({ id: at, version: read }) =>
    Internal.withBills((bills) => bills.endDispute(at, read)),
  "bills.bill.void": ({ id: at, reason, version: read }) =>
    Internal.withBills((bills) => bills.void(at, reason, read)),
  "bills.settings.get": () => Internal.withBillSettings((settings) => settings.get),
  "bills.settings.configure": (input) =>
    Internal.withBillSettings((settings) => settings.configure(input)),
});
