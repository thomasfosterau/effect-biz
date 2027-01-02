/** The tables of webhooks, declared once. */

import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = WebhookEndpoint.WebhookEndpoint;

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

/** The migrations that make them. */
export const module = Migrations.make({
  name: "webhooks",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_webhooks",
      declared: Effect.map(tables, ({ webhookEndpoints, indexes }) => [
        webhookEndpoints,
        ...indexes,
      ]),
    },
  ],
});
