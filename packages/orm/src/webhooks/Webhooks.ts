/**
 * Webhook endpoints and deliveries that are kept in the host's database:
 * Postgres, SQLite or Cloudflare D1. Signing secrets are in its
 * `SecretStore`. It provides the services of
 * `@thomasfosterau/effect-biz/webhooks`, and the queue that its sender needs.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookDeliveryQueue from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveryQueue";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { webhookDeliveries } from "./internal/webhookDeliveries.js";
import { webhookEndpoints } from "./internal/webhookEndpoints.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services =
  | WebhookEndpoints.WebhookEndpoints
  | WebhookDeliveries.WebhookDeliveries
  | WebhookDeliveryQueue.WebhookDeliveryQueue;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | SecretStore.SecretStore;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Webhooks from "@thomasfosterau/effect-biz-orm/webhooks/Webhooks";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Webhooks.module]);
 *
 * console.log(Webhooks.module.name, Layer.isLayer(Webhooks.layer), Effect.isEffect(migrate));
 * // "webhooks" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effectContext(
  Effect.gen(function* () {
    const { implementation, ...rest } = yield* webhookEndpoints();
    const deliveries = yield* webhookDeliveries(rest);

    return Context.make(
      WebhookEndpoints.WebhookEndpoints,
      yield* WebhookEndpoints.make(implementation),
    ).pipe(
      Context.add(
        WebhookDeliveries.WebhookDeliveries,
        yield* WebhookDeliveries.make(deliveries.implementation),
      ),
      Context.add(WebhookDeliveryQueue.WebhookDeliveryQueue, deliveries.queueing),
    );
  }),
);
