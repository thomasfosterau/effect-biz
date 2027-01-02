/**
 * Bills of materials over JSON:API.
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
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import type * as BillsOfMaterials from "./BillsOfMaterials.js";
import * as Explosion from "./Explosion.js";
import * as RolledUpCost from "./RolledUpCost.js";
import * as Internal from "./internal/api.js";

const equality = Filter.able(["eq", "in"]);

const { fields } = BillOfMaterials.BillOfMaterials;

const BillResource = Resource.make("bills-of-materials", {
  id: BillOfMaterials.BillOfMaterialsId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    variantId: fields.variantId.pipe(equality),
    productId: fields.productId.pipe(equality),
    status: fields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const billOf = (each: BillOfMaterials.BillOfMaterials) => ({
  type: "bills-of-materials" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

/** The answer of every command: one schema for them all keeps the OpenAPI document small. */
const BillDocument = [
  MediaType.asJsonApi(
    BillResource.document().annotate({ identifier: "BillOfMaterialsDocument" }),
    200,
  ),
] as const;

const { version } = JsonApi.VersionPayload.fields.meta.fields;

const billsQuery = JsonApiQuery.schema(BillResource, {
  filter: true,
  sort: ["revision"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    componentVariantId: Schema.optionalKey(fields.variantId),
  },
});

/** What a question about the company's bills is refused with. */
const questionErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
] as const;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `BillsOfMaterials`. */
export const BillGroup = Group.make("manufacturing")
  .add(
    Endpoint.create(BillResource, {
      identifier: "bill-of-materials.create",
      payload: JsonApi.createPayload("bills-of-materials", BillOfMaterials.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(BillResource, {
      identifier: "bill-of-materials.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(BillResource, {
      identifier: "bill-of-materials.list",
      query: billsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(BillResource, {
      identifier: "bill-of-materials.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("bills-of-materials"),
          id: BillOfMaterials.BillOfMaterialsId,
          attributes: BillOfMaterials.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.revise", {
      path: "/bills-of-materials/:id/revise",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.activate", {
      path: "/bills-of-materials/:id/activate",
      payload: JsonApi.actionPayload({ ...BillOfMaterials.ActivateInput.fields, version }),
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.retire", {
      path: "/bills-of-materials/:id/retire",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.archive", {
      path: "/bills-of-materials/:id/archive",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.action(BillResource, "bill-of-materials.restore", {
      path: "/bills-of-materials/:id/restore",
      payload: JsonApi.VersionPayload,
      success: BillDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.explode", {
      path: "/bills-of-materials/explode",
      payload: JsonApi.actionPayload(Explosion.ExplodeInput.fields),
      success: JsonApi.actionPayload(Explosion.Explosion.fields),
      error: questionErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.where-used", {
      path: "/bills-of-materials/where-used",
      payload: JsonApi.actionPayload(Explosion.WhereUsedInput.fields),
      success: JsonApi.actionPayload(Explosion.WhereUsed.fields),
      error: questionErrors,
    }),
    Endpoint.collectionAction(BillResource, "bill-of-materials.roll-up-cost", {
      path: "/bills-of-materials/roll-up-cost",
      payload: JsonApi.actionPayload(Explosion.CostInput.fields),
      success: JsonApi.actionPayload(RolledUpCost.RolledUpCost.fields),
      error: questionErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const billDocument = Effect.map((bill: BillOfMaterials.BillOfMaterials) =>
  Handlers.data(billOf(bill)),
);

/**
 * The handlers of {@link BillGroup}, over `BillsOfMaterials`. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as ManufacturingHttpApi from "@thomasfosterau/effect-biz/manufacturing/HttpApi";
 *
 * // The host's API: its other groups, then this one.
 * const HostApi = HttpApi.make("host").add(ManufacturingHttpApi.BillGroup);
 *
 * // Give it the service with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const ManufacturingLive = HttpApiBuilder.group(HostApi, "manufacturing", (handlers) =>
 *   handlers.handleAll(ManufacturingHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/bills-of-materials/{id}/retire"]?.post?.operationId); // "manufacturing.bill-of-materials.retire"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof BillGroup,
  BillsOfMaterials.BillsOfMaterials | Api.CallerServices
> = {
  "bill-of-materials.create": ({ payload }) =>
    Internal.withBills((bills) => bills.create(payload.data.attributes)).pipe(billDocument),
  "bill-of-materials.get": ({ params }) =>
    Internal.withBills((bills) => bills.get(params.id)).pipe(billDocument),
  "bill-of-materials.list": ({ query }) =>
    Effect.gen(function* () {
      const { componentVariantId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListBills, query);
      const page = yield* Internal.findBills({
        ...request,
        ...(componentVariantId !== undefined && { componentVariantIds: [componentVariantId] }),
      });

      return JsonApi.collectionOf(
        page,
        billOf,
        "/bills-of-materials",
        JsonApiQuery.canonicalPairs(billsQuery)(query),
      );
    }),
  "bill-of-materials.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withBills((bills) => bills.update(params.id, data.attributes, data.meta.version)),
    ).pipe(billDocument),
  "bill-of-materials.revise": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.revise(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.activate": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) =>
      bills.activate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(billDocument),
  "bill-of-materials.retire": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.retire(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.archive": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.archive(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.restore": ({ params, payload: { meta } }) =>
    Internal.withBills((bills) => bills.restore(params.id, meta.version)).pipe(billDocument),
  "bill-of-materials.explode": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.explode(meta)),
      (explosion) => ({ meta: explosion }),
    ),
  "bill-of-materials.where-used": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.whereUsed(meta)),
      (uses) => ({ meta: uses }),
    ),
  "bill-of-materials.roll-up-cost": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withBills((bills) => bills.rollUpCost(meta)),
      (cost) => ({ meta: cost }),
    ),
};
