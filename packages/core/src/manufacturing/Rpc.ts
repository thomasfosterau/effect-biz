/**
 * Bills of materials over `effect/rpc`: the same commands and queries as over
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
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Explosion from "./Explosion.js";
import * as RolledUpCost from "./RolledUpCost.js";
import * as Internal from "./internal/api.js";

const error = Api.Errors;

const success = BillOfMaterials.BillOfMaterials;

const id = BillOfMaterials.BillOfMaterialsId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `BillsOfMaterials`. */
export const BillRpcs = RpcGroup.make(
  Rpc.make("bill-of-materials.create", { payload: BillOfMaterials.CreateInput, success, error }),
  Rpc.make("bill-of-materials.get", { payload: { id }, success, error }),
  Rpc.make("bill-of-materials.list", {
    payload: Internal.SearchBills,
    success: Api.page(success),
    error,
  }),
  Rpc.make("bill-of-materials.update", {
    payload: { id, input: BillOfMaterials.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("bill-of-materials.revise", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.activate", {
    payload: { id, input: BillOfMaterials.ActivateInput, version },
    success,
    error,
  }),
  Rpc.make("bill-of-materials.retire", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.archive", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.restore", { payload: { id, version }, success, error }),
  Rpc.make("bill-of-materials.explode", {
    payload: Explosion.ExplodeInput,
    success: Explosion.Explosion,
    error,
  }),
  Rpc.make("bill-of-materials.where-used", {
    payload: Explosion.WhereUsedInput,
    success: Explosion.WhereUsed,
    error,
  }),
  Rpc.make("bill-of-materials.roll-up-cost", {
    payload: Explosion.CostInput,
    success: RolledUpCost.RolledUpCost,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("manufacturing.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link BillRpcs}, over `BillsOfMaterials`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as ManufacturingRpc from "@thomasfosterau/effect-biz/manufacturing/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(ManufacturingRpc.BillRpcs).pipe(
 *   Layer.provide(ManufacturingRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(ManufacturingRpc.BillRpcs.requests.has("manufacturing.bill-of-materials.activate")); // true
 * ```
 */
export const layer = BillRpcs.toLayer({
  "manufacturing.bill-of-materials.create": (input) =>
    Internal.withBills((bills) => bills.create(input)),
  "manufacturing.bill-of-materials.get": (payload) =>
    Internal.withBills((bills) => bills.get(payload.id)),
  "manufacturing.bill-of-materials.list": Internal.findBills,
  "manufacturing.bill-of-materials.update": (payload) =>
    Internal.withBills((bills) => bills.update(payload.id, payload.input, payload.version)),
  "manufacturing.bill-of-materials.revise": (payload) =>
    Internal.withBills((bills) => bills.revise(payload.id, payload.version)),
  "manufacturing.bill-of-materials.activate": (payload) =>
    Internal.withBills((bills) => bills.activate(payload.id, payload.input, payload.version)),
  "manufacturing.bill-of-materials.retire": (payload) =>
    Internal.withBills((bills) => bills.retire(payload.id, payload.version)),
  "manufacturing.bill-of-materials.archive": (payload) =>
    Internal.withBills((bills) => bills.archive(payload.id, payload.version)),
  "manufacturing.bill-of-materials.restore": (payload) =>
    Internal.withBills((bills) => bills.restore(payload.id, payload.version)),
  "manufacturing.bill-of-materials.explode": (input) =>
    Internal.withBills((bills) => bills.explode(input)),
  "manufacturing.bill-of-materials.where-used": (input) =>
    Internal.withBills((bills) => bills.whereUsed(input)),
  "manufacturing.bill-of-materials.roll-up-cost": (input) =>
    Internal.withBills((bills) => bills.rollUpCost(input)),
});
