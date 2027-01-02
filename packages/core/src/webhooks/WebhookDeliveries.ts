/**
 * The webhook delivery log, which a provider implements: what was sent to
 * which endpoint, how it answered, and sending one again.
 *
 * See {@link WebhookDeliveries} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import * as WebhookDelivery from "./WebhookDelivery.js";

/** What a caller may do with webhook deliveries. */
export type Verb = "read" | "list" | "replay";

/**
 * The actions this service authorises, on `WebhookDelivery::"<id>"`, for the
 * host's `AuthorizationModel`. Whoever may read a delivery sees the event
 * that was sent.
 */
export const actions: Authorization.Catalogue<"webhook-delivery", Verb> = Authorization.catalogue({
  resource: "webhook-delivery",
  entityType: WebhookDelivery.ENTITY,
  verbs: ["read", "list", "replay"],
});

/** The webhook delivery log's methods. */
export interface Service {
  /** The one with this id. */
  readonly get: (
    id: WebhookDelivery.WebhookDeliveryId,
  ) => Effect.Effect<
    WebhookDelivery.WebhookDelivery,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match, such as those of one `endpointId` with one `status`. */
  readonly find: (
    query: Query.Query<WebhookDelivery.WebhookDelivery>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<WebhookDelivery.WebhookDelivery>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * Sends a settled delivery again, with every retry. The receiver gets the
   * same `webhook-id` as before, so one that acted on it can tell. Neither a
   * pending delivery nor one whose endpoint is off can be (`InvalidTransition`).
   */
  readonly replay: (
    id: WebhookDelivery.WebhookDeliveryId,
    version?: number,
  ) => Effect.Effect<WebhookDelivery.WebhookDelivery, CommandError, CallContext>;
}

/**
 * The {@link WebhookDeliveries} service.
 *
 * @example
 * ```ts
 * import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
 *
 * console.log(WebhookDeliveries.actions.action("replay")); // "webhook-delivery:replay"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class WebhookDeliveries extends Context.Service<WebhookDeliveries, Service>()(
  "@effect-biz/webhooks/WebhookDeliveries/WebhookDeliveries",
) {}

/** What a provider writes of {@link WebhookDeliveries}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("WebhookDeliveries.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("WebhookDeliveries.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      replay: Effect.fn("WebhookDeliveries.replay")(function* (id, version) {
        yield* authorize("replay", id);
        return yield* provider.replay(id, version);
      }),
    };
  });
