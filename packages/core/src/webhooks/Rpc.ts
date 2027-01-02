/**
 * Outgoing webhooks over `effect/rpc`: the same commands and queries as over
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
import * as Internal from "./internal/api.js";
import * as WebhookDelivery from "./WebhookDelivery.js";
import * as WebhookEndpoint from "./WebhookEndpoint.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const endpointId = { id: WebhookEndpoint.WebhookEndpointId };

const deliveryId = { id: WebhookDelivery.WebhookDeliveryId };

const withSecret = Schema.Struct({
  endpoint: WebhookEndpoint.WebhookEndpoint,
  ...Internal.secretFields,
});

/**
 * Every command and query of `WebhookEndpoints` and `WebhookDeliveries`. Only
 * `endpoint.create`, `endpoint.rotate-secret` and `endpoint.reveal-secret`
 * answer with a signing secret.
 */
export const WebhooksRpcs = RpcGroup.make(
  Rpc.make("endpoint.create", {
    payload: WebhookEndpoint.CreateInput,
    success: withSecret,
    error,
  }),
  Rpc.make("endpoint.get", {
    payload: endpointId,
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.list", {
    payload: Internal.ListEndpoints,
    success: Api.page(WebhookEndpoint.WebhookEndpoint),
    error,
  }),
  Rpc.make("endpoint.update", {
    payload: { ...endpointId, input: WebhookEndpoint.UpdateInput, version },
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.enable", {
    payload: { ...endpointId, version },
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.disable", {
    payload: { ...endpointId, version },
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.archive", {
    payload: { ...endpointId, version },
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.restore", {
    payload: { ...endpointId, version },
    success: WebhookEndpoint.WebhookEndpoint,
    error,
  }),
  Rpc.make("endpoint.rotate-secret", {
    payload: { ...endpointId, input: Schema.optionalKey(WebhookEndpoint.RotateInput), version },
    success: withSecret,
    error,
  }),
  Rpc.make("endpoint.reveal-secret", {
    payload: endpointId,
    success: Internal.secretFields.secret,
    error,
  }),
  Rpc.make("delivery.get", {
    payload: deliveryId,
    success: WebhookDelivery.WebhookDelivery,
    error,
  }),
  Rpc.make("delivery.list", {
    payload: Internal.ListDeliveries,
    success: Api.page(WebhookDelivery.WebhookDelivery),
    error,
  }),
  Rpc.make("delivery.replay", {
    payload: { ...deliveryId, version },
    success: WebhookDelivery.WebhookDelivery,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("webhooks.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link WebhooksRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as WebhooksRpc from "@thomasfosterau/effect-biz/webhooks/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(WebhooksRpc.WebhooksRpcs).pipe(
 *   Layer.provide(WebhooksRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(WebhooksRpc.WebhooksRpcs.requests.has("webhooks.delivery.replay")); // true
 * ```
 */
export const layer = WebhooksRpcs.toLayer({
  "webhooks.endpoint.create": (input) =>
    Internal.withEndpoints((endpoints) => endpoints.create(input)),
  "webhooks.endpoint.get": ({ id }) => Internal.withEndpoints((endpoints) => endpoints.get(id)),
  "webhooks.endpoint.list": Internal.findEndpoints,
  "webhooks.endpoint.update": ({ id, input, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.update(id, input, read)),
  "webhooks.endpoint.enable": ({ id, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.enable(id, read)),
  "webhooks.endpoint.disable": ({ id, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.disable(id, read)),
  "webhooks.endpoint.archive": ({ id, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.archive(id, read)),
  "webhooks.endpoint.restore": ({ id, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.restore(id, read)),
  "webhooks.endpoint.rotate-secret": ({ id, input, version: read }) =>
    Internal.withEndpoints((endpoints) => endpoints.rotateSecret(id, input, read)),
  "webhooks.endpoint.reveal-secret": ({ id }) =>
    Internal.withEndpoints((endpoints) => endpoints.revealSecret(id)),
  "webhooks.delivery.get": ({ id }) => Internal.withDeliveries((deliveries) => deliveries.get(id)),
  "webhooks.delivery.list": Internal.findDeliveries,
  "webhooks.delivery.replay": ({ id, version: read }) =>
    Internal.withDeliveries((deliveries) => deliveries.replay(id, read)),
});
