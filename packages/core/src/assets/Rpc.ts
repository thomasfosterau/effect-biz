/**
 * Assets and their files over `effect/rpc`: the same commands and queries as
 * over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Attachments from "../Attachments.js";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Asset from "./Asset.js";
import * as AssetFile from "./AssetFile.js";
import * as Internal from "./internal/api.js";
import * as Placement from "./Placement.js";

const error = Api.Errors;

const success = Asset.Asset;

const id = Asset.AssetId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Assets`. */
export const AssetRpcs = RpcGroup.make(
  Rpc.make("asset.create", { payload: Asset.CreateInput, success, error }),
  Rpc.make("asset.get", { payload: { id }, success, error }),
  Rpc.make("asset.list", { payload: Internal.SearchAssets, success: Api.page(success), error }),
  Rpc.make("asset.update", { payload: { id, input: Asset.UpdateInput, version }, success, error }),
  Rpc.make("asset.set-status", {
    payload: { id, status: Asset.WorkingStatus, version },
    success,
    error,
  }),
  Rpc.make("asset.transfer", {
    payload: { id, input: Asset.TransferInput, version },
    success,
    error,
  }),
  Rpc.make("asset.dispose", {
    payload: { id, input: Asset.DisposeInput, version },
    success,
    error,
  }),
  Rpc.make("asset.split", { payload: { id, input: Asset.SplitInput, version }, success, error }),
  Rpc.make("asset.merge", { payload: { id, input: Asset.MergeInput, version }, success, error }),
  Rpc.make("asset.placements", {
    payload: { id, page: Schema.optionalKey(Api.PageRequest) },
    success: Api.page(Placement.Placement),
    error,
  }),
  Rpc.make("asset.placement-on", {
    payload: { id, day: CalendarDate.CalendarDate },
    success: Schema.OptionFromNullOr(Placement.Placement),
    error,
  }),
  Rpc.make("asset.archive", { payload: { id, version }, success, error }),
  Rpc.make("asset.restore", { payload: { id, version }, success, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("assets.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link AssetRpcs}, over `Assets`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as AssetsRpc from "@thomasfosterau/effect-biz/assets/Rpc";
 *
 * // Give it the service, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(AssetsRpc.AssetRpcs).pipe(
 *   Layer.provide(AssetsRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(AssetsRpc.AssetRpcs.requests.has("assets.asset.transfer")); // true
 * ```
 */
export const layer = AssetRpcs.toLayer({
  "assets.asset.create": (input) => Internal.withAssets((assets) => assets.create(input)),
  "assets.asset.get": (payload) => Internal.withAssets((assets) => assets.get(payload.id)),
  "assets.asset.list": Internal.findAssets,
  "assets.asset.update": (payload) =>
    Internal.withAssets((assets) => assets.update(payload.id, payload.input, payload.version)),
  "assets.asset.set-status": (payload) =>
    Internal.withAssets((assets) => assets.setStatus(payload.id, payload.status, payload.version)),
  "assets.asset.transfer": (payload) =>
    Internal.withAssets((assets) => assets.transfer(payload.id, payload.input, payload.version)),
  "assets.asset.dispose": (payload) =>
    Internal.withAssets((assets) => assets.dispose(payload.id, payload.input, payload.version)),
  "assets.asset.split": (payload) =>
    Internal.withAssets((assets) => assets.split(payload.id, payload.input, payload.version)),
  "assets.asset.merge": (payload) =>
    Internal.withAssets((assets) => assets.merge(payload.id, payload.input, payload.version)),
  "assets.asset.placements": (payload) =>
    Internal.withAssets((assets) => assets.placements(payload.id, payload.page)),
  "assets.asset.placement-on": (payload) =>
    Internal.withAssets((assets) => assets.placementOn(payload.id, payload.day)),
  "assets.asset.archive": (payload) =>
    Internal.withAssets((assets) => assets.archive(payload.id, payload.version)),
  "assets.asset.restore": (payload) =>
    Internal.withAssets((assets) => assets.restore(payload.id, payload.version)),
});

/** The command of `Acquisitions`, in a group of its own, for a host that keeps inventory. */
export const AcquisitionRpcs = RpcGroup.make(
  Rpc.make("asset.capitalise", { payload: Asset.CapitaliseInput, success, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("asset-acquisitions.")
  .middleware(Api.RpcContext);

/** The handler of {@link AcquisitionRpcs}, over `Acquisitions`. */
export const layerAcquisitions = AcquisitionRpcs.toLayer({
  "asset-acquisitions.asset.capitalise": (input) =>
    Internal.withAcquisitions((acquisitions) => acquisitions.capitalise(input)),
});

const fileId = Attachments.AttachmentId;

/** Every command and query of `AssetFiles`, in a group of its own, for a host that keeps files. */
export const AssetFileRpcs = RpcGroup.make(
  Rpc.make("file.add", {
    payload: { id, input: AssetFile.Upload },
    success: AssetFile.AssetFile,
    error,
  }),
  Rpc.make("file.list", {
    payload: { id, page: Schema.optionalKey(Api.PageRequest) },
    success: Api.page(AssetFile.AssetFile),
    error,
  }),
  Rpc.make("file.download", { payload: { id, fileId }, success: AssetFile.Download, error }),
  Rpc.make("file.remove", { payload: { id, fileId }, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("asset-files.")
  .middleware(Api.RpcContext);

/** The handlers of {@link AssetFileRpcs}, over `AssetFiles`. */
export const layerFiles = AssetFileRpcs.toLayer({
  "asset-files.file.add": (payload) =>
    Internal.withFiles((files) => files.add(payload.id, payload.input)),
  "asset-files.file.list": (payload) =>
    Internal.withFiles((files) => files.list(payload.id, payload.page)),
  "asset-files.file.download": (payload) =>
    Internal.withFiles((files) => files.download(payload.id, payload.fileId)),
  "asset-files.file.remove": (payload) =>
    Internal.withFiles((files) => files.remove(payload.id, payload.fileId)),
});
