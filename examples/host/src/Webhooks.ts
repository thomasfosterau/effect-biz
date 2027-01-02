/**
 * Webhooks to the addresses that a tenant registers: which events it may
 * choose from, and what sends them.
 */
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
import * as WebhookRoute from "@thomasfosterau/effect-biz/webhooks/WebhookRoute";
import * as WebhookSender from "@thomasfosterau/effect-biz/webhooks/WebhookSender";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as DnsPromises from "node:dns/promises";

/** Starts a delivery of each of these events to each endpoint that wants it. Add what yours may see. */
export const route = WebhookRoute.make({
  events: [
    SalesOrderEvent.Confirmed,
    SalesOrderEvent.Cancelled,
    SalesOrderEvent.Fulfilled,
    ShipmentEvent.Shipped,
    ShipmentEvent.Delivered,
    InvoiceEvent.Issued,
    InvoiceEvent.Voided,
  ],
});

/** Looks up where a webhook would go, so that none goes to this machine's own network. */
const resolver = Layer.succeed(Destination.HostResolver, {
  lookup: (name) =>
    Effect.tryPromise({
      try: () => DnsPromises.lookup(name, { all: true }),
      catch: () => new BizError.Unavailable({ service: "dns" }),
    }).pipe(Effect.map(Array.map(({ address }) => address))),
});

/** Sends what is due, with a client of its own: nothing of the host's goes along. */
export const layerSender = (options?: WebhookSender.Options) =>
  WebhookSender.layer(options).pipe(Layer.provide([resolver, FetchHttpClient.layer]));
