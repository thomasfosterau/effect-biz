/**
 * Assets and their files over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link handlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as Attachments from "../Attachments.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Department from "../hr/Department.js";
import * as Employee from "../hr/Employee.js";
import * as Location from "../inventory/Location.js";
import * as StockRecord from "../inventory/StockRecord.js";
import * as JsonApi from "../JsonApi.js";
import * as Asset from "./Asset.js";
import * as AssetFile from "./AssetFile.js";
import type * as Acquisitions from "./Acquisitions.js";
import type * as AssetFiles from "./AssetFiles.js";
import type * as Assets from "./Assets.js";
import * as Internal from "./internal/api.js";
import * as Placement from "./Placement.js";

const equality = Filter.able(["eq", "in"]);

const { fields } = Asset.Asset;

const AssetResource = Resource.make("assets", {
  id: Asset.AssetId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    number: fields.number.pipe(equality),
    category: fields.category.pipe(equality),
    status: fields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const assetOf = (each: Asset.Asset) => ({
  type: "assets" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const AssetDocument = [
  MediaType.asJsonApi(AssetResource.document().annotate({ identifier: "AssetDocument" }), 200),
] as const;

const assetsQuery = JsonApiQuery.schema(AssetResource, {
  filter: true,
  sort: ["number", "category"],
  page: JsonApi.page,
  parameters: {
    ...JsonApi.listParameters,
    serialNumber: Schema.optionalKey(Schema.String),
    parentId: Schema.optionalKey(Asset.AssetId),
    warehouseId: Schema.optionalKey(Location.WarehouseId),
    locationId: Schema.optionalKey(Location.LocationId),
    custodianId: Schema.optionalKey(Employee.EmployeeId),
    departmentId: Schema.optionalKey(Department.DepartmentId),
    receiptLineId: Schema.optionalKey(StockRecord.LineId),
  },
});

const PlacementResource = Resource.make("asset-placements", {
  id: Placement.PlacementId,
  attributes: Struct.omit(Placement.Placement.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const placementOf = (each: Placement.Placement) => ({
  type: "asset-placements" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const placementsQuery = JsonApiQuery.schema(PlacementResource, { page: JsonApi.page });

const FileResource = Resource.make("asset-files", {
  id: Attachments.AttachmentId,
  attributes: Struct.omit(AssetFile.AssetFile.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const fileOf = (each: AssetFile.AssetFile) => ({
  type: "asset-files" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const FileDocument = [
  MediaType.asJsonApi(FileResource.document().annotate({ identifier: "AssetFileDocument" }), 200),
] as const;

const filesQuery = JsonApiQuery.schema(FileResource, { page: JsonApi.page });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** What a list of something of an asset's is refused with. */
const listErrors = [JsonApi.NotFound, JsonApi.InvalidQuery] as const;

const ofAsset = { id: Asset.AssetId };

/** Every command and query of `Assets`. */
export const AssetGroup = Group.make("assets")
  .add(
    Endpoint.create(AssetResource, {
      identifier: "asset.create",
      payload: JsonApi.createPayload("assets", Asset.CreateInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(AssetResource, { identifier: "asset.get", error: JsonApi.NotFound }),
    Endpoint.list(AssetResource, {
      identifier: "asset.list",
      query: assetsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(AssetResource, {
      identifier: "asset.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("assets"),
          id: Asset.AssetId,
          attributes: Asset.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(AssetResource, "asset.set-status", {
      path: "/assets/:id/set-status",
      payload: JsonApi.actionPayload({ status: Asset.WorkingStatus, version }),
      success: AssetDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AssetResource, "asset.transfer", {
      path: "/assets/:id/transfer",
      payload: JsonApi.actionPayload({ ...Asset.TransferInput.fields, version }),
      success: AssetDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AssetResource, "asset.dispose", {
      path: "/assets/:id/dispose",
      payload: JsonApi.actionPayload({ ...Asset.DisposeInput.fields, version }),
      success: AssetDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AssetResource, "asset.split", {
      path: "/assets/:id/split",
      payload: JsonApi.actionPayload({ ...Asset.SplitInput.fields, version }),
      success: AssetDocument,
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.action(AssetResource, "asset.merge", {
      path: "/assets/:id/merge",
      payload: JsonApi.actionPayload({ ...Asset.MergeInput.fields, version }),
      success: AssetDocument,
      error: ruleErrors,
    }),
    Endpoint.list(PlacementResource, {
      identifier: "asset.placements",
      path: "/assets/:id/placements",
      params: ofAsset,
      query: placementsQuery,
      error: listErrors,
    }),
    Endpoint.list(PlacementResource, {
      identifier: "asset.placement-on",
      path: "/assets/:id/placement-on/:day",
      params: { ...ofAsset, day: CalendarDate.CalendarDate },
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.action(AssetResource, "asset.archive", {
      path: "/assets/:id/archive",
      payload: JsonApi.VersionPayload,
      success: AssetDocument,
      error: ruleErrors,
    }),
    Endpoint.action(AssetResource, "asset.restore", {
      path: "/assets/:id/restore",
      payload: JsonApi.VersionPayload,
      success: AssetDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** The command of `Acquisitions`, in a group of its own, for a host that keeps inventory. */
export const AcquisitionGroup = Group.make("asset-acquisitions")
  .add(
    Endpoint.collectionAction(AssetResource, "asset.capitalise", {
      path: "/assets/capitalise",
      payload: JsonApi.actionPayload(Asset.CapitaliseInput.fields),
      success: AssetDocument,
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const ofFile = { ...ofAsset, fileId: Attachments.AttachmentId };

/** Every command and query of `AssetFiles`, in a group of its own, for a host that keeps files. */
export const AssetFileGroup = Group.make("asset-files")
  .add(
    Endpoint.action(FileResource, "file.add", {
      path: "/assets/:id/files",
      params: ofAsset,
      payload: JsonApi.actionPayload(AssetFile.Upload.fields),
      success: FileDocument,
      idempotency: true,
      error: [
        JsonApi.NotFound,
        JsonApi.ValidationError,
        JsonApi.ConcurrencyConflict,
        JsonApi.InvalidTransition,
      ],
    }),
    Endpoint.list(FileResource, {
      identifier: "file.list",
      path: "/assets/:id/files",
      params: ofAsset,
      query: filesQuery,
      error: listErrors,
    }),
    // Always octets, as the type an uploader claimed would have a browser run what it should save.
    HttpApiEndpoint.get("file.download", "/assets/:id/files/:fileId", {
      params: ofFile,
      success: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
      error: [JsonApi.NotFound, JsonApi.BusinessRuleViolation],
    }),
    HttpApiEndpoint.delete("file.remove", "/assets/:id/files/:fileId", {
      params: ofFile,
      error: [
        JsonApi.NotFound,
        JsonApi.ValidationError,
        JsonApi.ConcurrencyConflict,
        JsonApi.InvalidTransition,
      ],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const assetDocument = Effect.map((each: Asset.Asset) => Handlers.data(assetOf(each)));

/**
 * The handlers of {@link AssetGroup}, over `Assets`. The host implements the
 * group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as AssetsHttpApi from "@thomasfosterau/effect-biz/assets/HttpApi";
 *
 * // The host's API: its other groups, then this one.
 * const HostApi = HttpApi.make("host").add(AssetsHttpApi.AssetGroup);
 *
 * // Give it the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const AssetsLive = HttpApiBuilder.group(HostApi, "assets", (handlers) =>
 *   handlers.handleAll(AssetsHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/assets/{id}/transfer"]?.post?.operationId); // "assets.asset.transfer"
 * ```
 */
export const handlers: JsonApi.HandlersOf<typeof AssetGroup, Assets.Assets | Api.CallerServices> = {
  "asset.create": ({ payload }) =>
    Internal.withAssets((assets) => assets.create(payload.data.attributes)).pipe(assetDocument),
  "asset.get": ({ params }) =>
    Internal.withAssets((assets) => assets.get(params.id)).pipe(assetDocument),
  "asset.list": ({ query }) =>
    Effect.gen(function* () {
      const { serialNumber, parentId, warehouseId, locationId, custodianId, departmentId } = query;
      const { receiptLineId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListAssets, query);
      const page = yield* Internal.findAssets({
        ...request,
        holding: {
          ...(serialNumber !== undefined && { serialNumber }),
          ...(parentId !== undefined && { parentIds: [parentId] }),
          ...(warehouseId !== undefined && { warehouseIds: [warehouseId] }),
          ...(locationId !== undefined && { locationIds: [locationId] }),
          ...(custodianId !== undefined && { custodianIds: [custodianId] }),
          ...(departmentId !== undefined && { departmentIds: [departmentId] }),
          ...(receiptLineId !== undefined && { receiptLineIds: [receiptLineId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        assetOf,
        "/assets",
        JsonApiQuery.canonicalPairs(assetsQuery)(query),
      );
    }),
  "asset.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withAssets((assets) => assets.update(params.id, data.attributes, data.meta.version)),
    ).pipe(assetDocument),
  "asset.set-status": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) => assets.setStatus(params.id, meta.status, meta.version)).pipe(
      assetDocument,
    ),
  "asset.transfer": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) =>
      assets.transfer(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(assetDocument),
  "asset.dispose": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) =>
      assets.dispose(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(assetDocument),
  "asset.split": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) =>
      assets.split(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(assetDocument),
  "asset.merge": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) =>
      assets.merge(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(assetDocument),
  "asset.placements": ({ params, query }) =>
    Effect.map(
      Internal.withAssets((assets) => assets.placements(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          placementOf,
          `/assets/${params.id}/placements`,
          JsonApiQuery.canonicalPairs(placementsQuery)(query),
        ),
    ),
  // As a list, as there may be none.
  "asset.placement-on": ({ params }) =>
    Effect.map(
      Internal.withAssets((assets) => assets.placementOn(params.id, params.day)),
      (placement) => Handlers.collection(Array.map(Option.toArray(placement), placementOf)),
    ),
  "asset.archive": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) => assets.archive(params.id, meta.version)).pipe(assetDocument),
  "asset.restore": ({ params, payload: { meta } }) =>
    Internal.withAssets((assets) => assets.restore(params.id, meta.version)).pipe(assetDocument),
};

/** The handler of {@link AcquisitionGroup}, over `Acquisitions`. */
export const acquisitionHandlers: JsonApi.HandlersOf<
  typeof AcquisitionGroup,
  Acquisitions.Acquisitions | Api.CallerServices
> = {
  "asset.capitalise": ({ payload: { meta } }) =>
    Internal.withAcquisitions((acquisitions) => acquisitions.capitalise(meta)).pipe(assetDocument),
};

/** The handlers of {@link AssetFileGroup}, over `AssetFiles`. */
export const fileHandlers: JsonApi.HandlersOf<
  typeof AssetFileGroup,
  AssetFiles.AssetFiles | Api.CallerServices
> = {
  "file.add": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withFiles((files) => files.add(params.id, meta)),
      (file) => Handlers.data(fileOf(file)),
    ),
  "file.list": ({ params, query }) =>
    Effect.map(
      Internal.withFiles((files) => files.list(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          fileOf,
          `/assets/${params.id}/files`,
          JsonApiQuery.canonicalPairs(filesQuery)(query),
        ),
    ),
  "file.download": ({ params }) =>
    Effect.map(
      Internal.withFiles((files) => files.download(params.id, params.fileId)),
      ({ file, content }) =>
        HttpServerResponse.uint8Array(content, {
          contentType: "application/octet-stream",
          headers: Attachments.downloadHeaders(file.name),
        }),
    ),
  "file.remove": ({ params }) =>
    Internal.withFiles((files) => files.remove(params.id, params.fileId)),
};
