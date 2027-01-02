/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as WebhookDeliveries from "../WebhookDeliveries.js";
import * as WebhookDelivery from "../WebhookDelivery.js";
import * as WebhookEndpoint from "../WebhookEndpoint.js";
import * as WebhookEndpoints from "../WebhookEndpoints.js";

/** A signing secret, which only the answer that gives it out has in the clear. */
export const secretFields = { secret: Schema.RedactedFromValue(Schema.String) };

const endpointFields = WebhookEndpoint.WebhookEndpoint.fields;

/**
 * What a list of endpoints may be filtered and sorted by: not the URL, which
 * can hold a token that no address should.
 */
export const ListEndpoints = Api.listRequest({
  filter: { description: endpointFields.description, status: endpointFields.status },
  range: {},
  sort: ["description"],
});

const deliveryFields = WebhookDelivery.WebhookDelivery.fields;

/** What a list of deliveries may be filtered and sorted by. */
export const ListDeliveries = Api.listRequest({
  filter: {
    endpointId: deliveryFields.endpointId,
    eventId: deliveryFields.eventId,
    eventType: deliveryFields.eventType,
    status: deliveryFields.status,
  },
  range: {},
  sort: ["startedAt"],
});

/** Runs a call of `WebhookEndpoints` as the caller. */
export const withEndpoints = <A, E extends BizError.BizError, R>(
  call: (endpoints: WebhookEndpoints.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(WebhookEndpoints.WebhookEndpoints.use(call));

/** Runs a list of endpoints. */
export const findEndpoints = ({ query, page }: typeof ListEndpoints.Type) =>
  withEndpoints((endpoints) => endpoints.find(query, page));

/** Runs a call of `WebhookDeliveries` as the caller. */
export const withDeliveries = <A, E extends BizError.BizError, R>(
  call: (deliveries: WebhookDeliveries.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(WebhookDeliveries.WebhookDeliveries.use(call));

/** Runs a list of deliveries. */
export const findDeliveries = ({ query, page }: typeof ListDeliveries.Type) =>
  withDeliveries((deliveries) => deliveries.find(query, page));
