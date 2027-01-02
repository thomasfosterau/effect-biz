/**
 * Supplier bills over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link billHandlers} for an example.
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
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Document from "../purchasing/Document.js";
import * as Bill from "./Bill.js";
import type * as Bills from "./Bills.js";
import type * as BillSettings from "./BillSettings.js";
import * as Internal from "./internal/api.js";
import * as Settings from "./Settings.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = Bill.Bill;

const BillResource = Resource.make("bills", {
  id: Bill.BillId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    kind: fields.kind.pipe(equality),
    number: fields.number.pipe(equality),
    supplierId: fields.supplierId.pipe(equality),
    supplierNumber: fields.supplierNumber.pipe(equality),
    currency: fields.currency.pipe(equality),
    status: fields.status.pipe(equality),
    date: fields.date.pipe(range),
    dueOn: fields.dueOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const resourceOf = (each: Bill.Bill) => ({
  type: "bills" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const BillDocument = [
  MediaType.asJsonApi(BillResource.document().annotate({ identifier: "BillDocument" }), 200),
] as const;

/** The company's settings, as a list of one, or of none before it has any. */
const SettingsResource = Resource.make("bill-settings", {
  id: Settings.SettingsId,
  attributes: Struct.omit(Settings.Settings.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const settingsOf = (each: Settings.Settings) => ({
  type: "bill-settings" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const SettingsDocument = [
  MediaType.asJsonApi(
    SettingsResource.document().annotate({ identifier: "BillSettingsDocument" }),
    200,
  ),
] as const;

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** `true` or `false`, as a query string writes it. */
const Flag = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (written) => written === "true",
      encode: (isSo) => (isSo ? "true" : "false"),
    }),
  ),
);

const billsQuery = JsonApiQuery.schema(BillResource, {
  filter: true,
  sort: ["number", "date", "dueOn"],
  page: JsonApi.page,
  parameters: {
    orderId: Schema.optionalKey(Document.PurchaseOrderId),
    returnId: Schema.optionalKey(Document.PurchaseReturnId),
    isDisputed: Schema.optionalKey(Flag),
  },
});

const createErrors = [
  JsonApi.NotFound,
  JsonApi.AlreadyExists,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** The commands and queries of `Bills` and `BillSettings`. */
export const BillGroup = Group.make("bills")
  .add(
    Endpoint.create(BillResource, {
      identifier: "bill.create",
      payload: JsonApi.createPayload("bills", Bill.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(BillResource, { identifier: "bill.get", error: JsonApi.NotFound }),
    Endpoint.list(BillResource, {
      identifier: "bill.list",
      query: billsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(BillResource, {
      identifier: "bill.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("bills"),
          id: Bill.BillId,
          attributes: Bill.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: createErrors,
    }),
    Endpoint.action(BillResource, "bill.submit", {
      path: "/bills/:id/submit",
      payload: JsonApi.actionPayload({ comment: Schema.optionalKey(Document.Text), version }),
      success: BillDocument,
      error: createErrors,
    }),
    Endpoint.action(BillResource, "bill.revise", {
      path: "/bills/:id/revise",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: createErrors,
    }),
    Endpoint.action(BillResource, "bill.dispute", {
      path: "/bills/:id/dispute",
      payload: JsonApi.actionPayload({ reason: Document.Text, version }),
      success: BillDocument,
      error: createErrors,
    }),
    Endpoint.action(BillResource, "bill.end-dispute", {
      path: "/bills/:id/end-dispute",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: createErrors,
    }),
    Endpoint.action(BillResource, "bill.void", {
      path: "/bills/:id/void",
      payload: JsonApi.actionPayload({ reason: Schema.optionalKey(Document.Text), version }),
      success: BillDocument,
      error: createErrors,
    }),
    Endpoint.list(SettingsResource, { identifier: "settings.get" }),
    Endpoint.collectionAction(SettingsResource, "settings.configure", {
      method: "PATCH",
      path: "/bill-settings",
      payload: JsonApi.actionPayload(Settings.ConfigureInput.fields),
      success: SettingsDocument,
      error: [
        JsonApi.ValidationError,
        JsonApi.ConcurrencyConflict,
        JsonApi.NotFound,
        JsonApi.InvalidTransition,
      ],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const document = Effect.map((each: Bill.Bill) => Handlers.data(resourceOf(each)));

/**
 * The handlers of {@link BillGroup}, for the host to implement the group with
 * in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as BillsHttpApi from "@thomasfosterau/effect-biz/bills/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(BillsHttpApi.BillGroup);
 *
 * // Give them the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const BillsLive = HttpApiBuilder.group(HostApi, "bills", (handlers) =>
 *   handlers.handleAll(BillsHttpApi.billHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/bills/{id}/submit"]?.post?.operationId); // "bills.bill.submit"
 * ```
 */
export const billHandlers: JsonApi.HandlersOf<
  typeof BillGroup,
  Bills.Bills | BillSettings.BillSettings | Api.CallerServices
> = {
  "bill.create": ({ payload }) =>
    Internal.withBills((bills) => bills.create(payload.data.attributes)).pipe(document),
  "bill.get": ({ params }) => Internal.withBills((bills) => bills.get(params.id)).pipe(document),
  "bill.list": ({ query }) =>
    Effect.gen(function* () {
      const { orderId, returnId, isDisputed } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListBills, query);
      const page = yield* Internal.findBills({
        ...request,
        holding: {
          ...(orderId !== undefined && { orderIds: [orderId] }),
          ...(returnId !== undefined && { returnIds: [returnId] }),
          ...(isDisputed !== undefined && { isDisputed }),
        },
      });

      return JsonApi.collectionOf(
        page,
        resourceOf,
        "/bills",
        JsonApiQuery.canonicalPairs(billsQuery)(query),
      );
    }),
  "bill.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withBills((bills) => bills.update(params.id, data.attributes, data.meta.version)),
    ).pipe(document),
  "bill.submit": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.submit(params.id, meta.comment, meta.version)).pipe(
      document,
    ),
  "bill.revise": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.revise(params.id, meta.version)).pipe(document),
  "bill.dispute": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.dispute(params.id, meta.reason, meta.version)).pipe(
      document,
    ),
  "bill.end-dispute": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.endDispute(params.id, meta.version)).pipe(document),
  "bill.void": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.void(params.id, meta.reason, meta.version)).pipe(document),
  "settings.get": () =>
    Internal.withBillSettings((settings) => settings.get).pipe(
      Effect.map((settings) =>
        Handlers.collection(Array.map(Option.toArray(settings), settingsOf)),
      ),
    ),
  "settings.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBillSettings((settings) => settings.configure(meta)),
      (settings) => Handlers.data(settingsOf(settings)),
    ),
};
