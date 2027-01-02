import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookEndpointEvent from "@thomasfosterau/effect-biz/webhooks/WebhookEndpointEvent";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Webhooks from "../Webhooks.ts";
import * as Module from "./Module.ts";

export const webhooks = Module.make({
  // For admins: an endpoint is sent the tenant's events, and a delivery holds one.
  catalogues: [WebhookEndpoints.actions, WebhookDeliveries.actions],
  trail: Array.flatten([WebhookEndpointEvent.auditTrail]),
  // What the tenant's own systems are told.
  subscribers: Effect.all([Webhooks.route], { concurrency: 1 }),
});
