/**
 * Outgoing webhooks over JSON:API: a tenant's endpoints, their signing
 * secrets, and the log of what was sent.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link webhooksHandlers} for an example.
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
import * as Internal from "./internal/api.js";
import type * as WebhookDeliveries from "./WebhookDeliveries.js";
import * as WebhookDelivery from "./WebhookDelivery.js";
import * as WebhookEndpoint from "./WebhookEndpoint.js";
import type * as WebhookEndpoints from "./WebhookEndpoints.js";

const equality = Filter.able(["eq", "in"]);

const endpointFields = WebhookEndpoint.WebhookEndpoint.fields;

const EndpointResource = Resource.make("webhook-endpoints", {
  id: WebhookEndpoint.WebhookEndpointId,
  attributes: {
    ...Struct.omit(endpointFields, ["id", "audit"]),
    description: endpointFields.description.pipe(equality),
    status: endpointFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const endpointResourceOf = (endpoint: WebhookEndpoint.WebhookEndpoint) => ({
  type: "webhook-endpoints" as const,
  id: endpoint.id,
  attributes: Struct.omit(endpoint, ["id", "audit"]),
  meta: JsonApi.metaOf(endpoint),
});

const EndpointDocument = [
  MediaType.asJsonApi(
    EndpointResource.document().annotate({ identifier: "WebhookEndpointDocument" }),
    200,
  ),
] as const;

/** A document's `meta` with a signing secret, beside the endpoint that it is of. */
const SecretMeta = Schema.Struct(Internal.secretFields);

const SecretDocument = Schema.Struct({
  ...EndpointResource.document().fields,
  meta: SecretMeta,
}).annotate({ identifier: "WebhookEndpointSecretDocument" });

const endpointQuery = JsonApiQuery.schema(EndpointResource, {
  filter: true,
  sort: ["description"],
  page: JsonApi.page,
  parameters: JsonApi.listParameters,
});

const deliveryFields = WebhookDelivery.WebhookDelivery.fields;

const DeliveryResource = Resource.make("webhook-deliveries", {
  id: WebhookDelivery.WebhookDeliveryId,
  attributes: {
    ...Struct.omit(deliveryFields, ["id", "audit"]),
    endpointId: deliveryFields.endpointId.pipe(equality),
    eventId: deliveryFields.eventId.pipe(equality),
    eventType: deliveryFields.eventType.pipe(equality),
    status: deliveryFields.status.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const deliveryResourceOf = (delivery: WebhookDelivery.WebhookDelivery) => ({
  type: "webhook-deliveries" as const,
  id: delivery.id,
  attributes: Struct.omit(delivery, ["id", "audit"]),
  meta: JsonApi.metaOf(delivery),
});

const DeliveryDocument = [
  MediaType.asJsonApi(
    DeliveryResource.document().annotate({ identifier: "WebhookDeliveryDocument" }),
    200,
  ),
] as const;

const deliveryQuery = JsonApiQuery.schema(DeliveryResource, {
  filter: true,
  sort: ["startedAt"],
  page: JsonApi.page,
});

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

const endpointCommand = <const Name extends string>(name: Name) =>
  Endpoint.action(EndpointResource, `endpoint.${name}`, {
    path: `/webhook-endpoints/:id/${name}`,
    payload: JsonApi.VersionPayload,
    success: EndpointDocument,
    error: changeErrors,
  });

/**
 * Every command and query of `WebhookEndpoints` and `WebhookDeliveries`.
 *
 * Only `endpoint.create`, `endpoint.rotate-secret` and
 * `endpoint.reveal-secret` answer with a signing secret, in the document's
 * `meta.secret`. `endpoint.create` takes no `Idempotency-Key`, as the host's
 * store would then keep that answer, and the secret in it.
 */
export const WebhooksGroup = Group.make("webhooks")
  .add(
    Endpoint.create(EndpointResource, {
      identifier: "endpoint.create",
      payload: JsonApi.createPayload("webhook-endpoints", WebhookEndpoint.CreateInput),
      success: SecretDocument,
      error: changeErrors,
    }),
    Endpoint.get(EndpointResource, { identifier: "endpoint.get", error: JsonApi.NotFound }),
    Endpoint.list(EndpointResource, {
      identifier: "endpoint.list",
      query: endpointQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(EndpointResource, {
      identifier: "endpoint.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("webhook-endpoints"),
          id: WebhookEndpoint.WebhookEndpointId,
          attributes: WebhookEndpoint.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    endpointCommand("enable"),
    endpointCommand("disable"),
    endpointCommand("archive"),
    endpointCommand("restore"),
    Endpoint.action(EndpointResource, "endpoint.rotate-secret", {
      path: "/webhook-endpoints/:id/rotate-secret",
      payload: JsonApi.actionPayload({
        ...JsonApi.VersionPayload.fields.meta.fields,
        ...WebhookEndpoint.RotateInput.fields,
      }),
      success: [MediaType.asJsonApi(SecretDocument, 200)],
      error: changeErrors,
    }),
    Endpoint.action(EndpointResource, "endpoint.reveal-secret", {
      path: "/webhook-endpoints/:id/reveal-secret",
      success: Schema.Struct({ meta: SecretMeta }),
      error: JsonApi.NotFound,
    }),
    Endpoint.get(DeliveryResource, { identifier: "delivery.get", error: JsonApi.NotFound }),
    Endpoint.list(DeliveryResource, {
      identifier: "delivery.list",
      query: deliveryQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(DeliveryResource, "delivery.replay", {
      path: "/webhook-deliveries/:id/replay",
      payload: JsonApi.VersionPayload,
      success: DeliveryDocument,
      error: changeErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const endpointDocument = Effect.map((endpoint: WebhookEndpoint.WebhookEndpoint) =>
  Handlers.data(endpointResourceOf(endpoint)),
);

const secretDocument = Effect.map(({ endpoint, secret }: WebhookEndpoint.WithSecret) => ({
  ...Handlers.data(endpointResourceOf(endpoint)),
  meta: { secret },
}));

const deliveryDocument = Effect.map((delivery: WebhookDelivery.WebhookDelivery) =>
  Handlers.data(deliveryResourceOf(delivery)),
);

/**
 * The handlers of {@link WebhooksGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as WebhooksHttpApi from "@thomasfosterau/effect-biz/webhooks/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(WebhooksHttpApi.WebhooksGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const WebhooksLive = HttpApiBuilder.group(HostApi, "webhooks", (handlers) =>
 *   handlers.handleAll(WebhooksHttpApi.webhooksHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/webhook-endpoints"]?.post?.operationId); // "webhooks.endpoint.create"
 * ```
 */
export const webhooksHandlers: JsonApi.HandlersOf<
  typeof WebhooksGroup,
  WebhookEndpoints.WebhookEndpoints | WebhookDeliveries.WebhookDeliveries | Api.CallerServices
> = {
  "endpoint.create": ({ payload }) =>
    Internal.withEndpoints((endpoints) => endpoints.create(payload.data.attributes)).pipe(
      secretDocument,
    ),
  "endpoint.get": ({ params }) =>
    Internal.withEndpoints((endpoints) => endpoints.get(params.id)).pipe(endpointDocument),
  "endpoint.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListEndpoints, query);
      const page = yield* Internal.findEndpoints(request);

      return JsonApi.collectionOf(
        page,
        endpointResourceOf,
        "/webhook-endpoints",
        JsonApiQuery.canonicalPairs(endpointQuery)(query),
      );
    }),
  "endpoint.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withEndpoints((endpoints) =>
        endpoints.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(endpointDocument),
  "endpoint.enable": ({ params, payload: { meta } }) =>
    Internal.withEndpoints((endpoints) => endpoints.enable(params.id, meta.version)).pipe(
      endpointDocument,
    ),
  "endpoint.disable": ({ params, payload: { meta } }) =>
    Internal.withEndpoints((endpoints) => endpoints.disable(params.id, meta.version)).pipe(
      endpointDocument,
    ),
  "endpoint.archive": ({ params, payload: { meta } }) =>
    Internal.withEndpoints((endpoints) => endpoints.archive(params.id, meta.version)).pipe(
      endpointDocument,
    ),
  "endpoint.restore": ({ params, payload: { meta } }) =>
    Internal.withEndpoints((endpoints) => endpoints.restore(params.id, meta.version)).pipe(
      endpointDocument,
    ),
  "endpoint.rotate-secret": ({
    params,
    payload: {
      meta: { version, ...input },
    },
  }) =>
    Internal.withEndpoints((endpoints) => endpoints.rotateSecret(params.id, input, version)).pipe(
      secretDocument,
    ),
  "endpoint.reveal-secret": ({ params }) =>
    Effect.map(
      Internal.withEndpoints((endpoints) => endpoints.revealSecret(params.id)),
      (secret) => ({ meta: { secret } }),
    ),
  "delivery.get": ({ params }) =>
    Internal.withDeliveries((deliveries) => deliveries.get(params.id)).pipe(deliveryDocument),
  "delivery.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListDeliveries, query);
      const page = yield* Internal.findDeliveries(request);

      return JsonApi.collectionOf(
        page,
        deliveryResourceOf,
        "/webhook-deliveries",
        JsonApiQuery.canonicalPairs(deliveryQuery)(query),
      );
    }),
  "delivery.replay": ({ params, payload: { meta } }) =>
    Internal.withDeliveries((deliveries) => deliveries.replay(params.id, meta.version)).pipe(
      deliveryDocument,
    ),
};
