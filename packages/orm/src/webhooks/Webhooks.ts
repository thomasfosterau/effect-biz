/**
 * Webhook endpoints that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. Their signing secrets are in its `SecretStore`. It provides the services of `@thomasfosterau/effect-biz/webhooks`.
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
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import { webhookEndpoints } from "./internal/webhookEndpoints.js";
import * as Internal from "./internal/tables.js";

/** The services of the module. */
export type Services = WebhookEndpoints.WebhookEndpoints;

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
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.effect(
  WebhookEndpoints.WebhookEndpoints,
  Effect.flatMap(webhookEndpoints(), WebhookEndpoints.make),
);
