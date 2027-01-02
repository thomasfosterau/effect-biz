/**
 * The events a webhook endpoint's commands record, each at version 1. A payload
 * carries ids and a status, never the URL, which can hold a token.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as WebhookEndpoint from "./WebhookEndpoint.js";

/** What every event of a webhook endpoint carries. */
export const Payload = Schema.Struct({
  /** The webhook endpoint. */
  webhookEndpointId: WebhookEndpoint.WebhookEndpointId,
  /** Whether it gets events now, and why not. */
  status: WebhookEndpoint.Status,
});

/** What every event of a webhook endpoint carries. */
export type Payload = typeof Payload.Type;

/** The payload of a webhook endpoint's events. */
export const payloadOf = ({
  id,
  status,
}: Pick<WebhookEndpoint.WebhookEndpoint, "id" | "status">): Payload => ({
  webhookEndpointId: id,
  status,
});

/**
 * A webhook endpoint was created.
 *
 * @example
 * ```ts
 * import * as WebhookEndpointEvent from "@thomasfosterau/effect-biz/webhooks/WebhookEndpointEvent";
 *
 * console.log(WebhookEndpointEvent.Created.type, WebhookEndpointEvent.Created.version); // "webhooks.webhook-endpoint.created" 1
 * ```
 */
export const Created = DomainEvent.make("webhooks.webhook-endpoint.created", Payload);

/** A webhook endpoint was updated. */
export const Updated = DomainEvent.make("webhooks.webhook-endpoint.updated", Payload);

/** A webhook endpoint was turned on. */
export const Enabled = DomainEvent.make("webhooks.webhook-endpoint.enabled", Payload);

/** A webhook endpoint was turned off: by a person, or by its failures, as `status` says. */
export const Disabled = DomainEvent.make("webhooks.webhook-endpoint.disabled", Payload);

/** A webhook endpoint's signing secret was replaced. */
export const SecretRotated = DomainEvent.make("webhooks.webhook-endpoint.secret-rotated", Payload);

/** A webhook endpoint was archived. */
export const Archived = DomainEvent.make("webhooks.webhook-endpoint.archived", Payload);

/** A webhook endpoint was restored. */
export const Restored = DomainEvent.make("webhooks.webhook-endpoint.restored", Payload);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Enabled,
  Disabled,
  SecretRotated,
  Archived,
  Restored,
]);
