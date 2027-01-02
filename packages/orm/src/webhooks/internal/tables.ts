/** The tables of webhooks, declared once. */

import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as WebhookDelivery from "@thomasfosterau/effect-biz/webhooks/WebhookDelivery";
import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = WebhookEndpoint.WebhookEndpoint;
const delivery = WebhookDelivery.WebhookDelivery.fields;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const webhookEndpoints = declare.entity("webhook_endpoints", fields.id, {
    url: declare.text(fields.url),
    description: declare.text(fields.description),
    types: declare.json(fields.types),
    status: declare.text(fields.status),
    enabledAt: declare.timestamp(),
    secrets: declare.json(fields.secrets),
  });
  return {
    webhookEndpoints,
    indexes: declare.findIndexes(webhookEndpoints, { description: "text", status: "text" }),
  };
});

/** The log of deliveries, and the queue of those that are due. */
export const deliveryTables = Tables.make((declare) => {
  const webhookDeliveries = declare.entity("webhook_deliveries", delivery.id, {
    endpointId: declare.id(delivery.endpointId),
    eventId: declare.id(delivery.eventId),
    eventType: declare.text(delivery.eventType),
    body: declare.text(delivery.body),
    status: declare.text(delivery.status),
    startedAt: declare.timestamp(),
    tries: declare.integer(delivery.tries),
    attempts: declare.json(delivery.attempts),
    nextAttemptAt: declare.timestamp().nullable(),
    settledAt: declare.timestamp().nullable(),
  });
  // One row for each delivery, for what goes across tenants: it holds nothing of the event.
  const webhookQueue = declare.table("webhook_queue", {
    deliveryId: declare.id(delivery.id).primaryKey(),
    tenantId: declare.id(Tenancy.TenantId),
    endpointId: declare.id(delivery.endpointId),
    /** When it is next to be claimed: the end of its lease, while it is claimed. */
    dueAt: declare.timestamp().nullable(),
    settledAt: declare.timestamp().nullable(),
    deliveredAt: declare.timestamp().nullable(),
  });
  return {
    webhookDeliveries,
    webhookQueue,
    indexes: [
      declare.index(webhookDeliveries, "tenant_idx", [
        webhookDeliveries.tenantId,
        webhookDeliveries.id,
      ]),
      // An endpoint's log, by when each delivery started.
      declare.index(webhookDeliveries, "endpoint_idx", [
        webhookDeliveries.tenantId,
        webhookDeliveries.endpointId,
        webhookDeliveries.startedAt,
        webhookDeliveries.id,
      ]),
      declare.index(
        webhookDeliveries,
        "event_key",
        [webhookDeliveries.tenantId, webhookDeliveries.eventId, webhookDeliveries.endpointId],
        { unique: true },
      ),
      declare.index(webhookQueue, "due_at_idx", [webhookQueue.dueAt]),
      declare.index(webhookQueue, "settled_at_idx", [webhookQueue.settledAt]),
      declare.index(webhookQueue, "delivered_at_idx", [
        webhookQueue.tenantId,
        webhookQueue.endpointId,
        webhookQueue.deliveredAt,
      ]),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "webhooks",
  dependsOn: ["core"],
  // The sender claims every tenant's deliveries from one queue, and clears the old ones.
  acrossTenants: ["webhook_queue"],
  versions: [
    {
      id: "0001_create_webhooks",
      declared: Effect.map(tables, ({ webhookEndpoints, indexes }) => [
        webhookEndpoints,
        ...indexes,
      ]),
    },
    {
      id: "0002_create_webhook_deliveries",
      declared: Effect.map(
        Effect.all([tables, deliveryTables], { concurrency: 1 }),
        ([endpoints, { webhookDeliveries, webhookQueue, indexes }]) => [
          endpoints.webhookEndpoints,
          ...endpoints.indexes,
          webhookDeliveries,
          webhookQueue,
          ...indexes,
        ],
      ),
    },
  ],
});
