/**
 * The webhook endpoint service, which a provider implements.
 *
 * See {@link WebhookEndpoints} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  guarded,
  type Verb as CrudVerb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Destination from "./Destination.js";
import * as WebhookEndpoint from "./WebhookEndpoint.js";

/**
 * What a caller may do with webhook endpoints. `update` turns one on and off
 * too. `reveal` gives its signing secret, and `rotate` replaces it.
 */
export type Verb = CrudVerb | "rotate" | "reveal";

/**
 * The actions this service authorises, on `WebhookEndpoint::"<id>"`, for the
 * host's `AuthorizationModel`. Whoever may create or update an endpoint can
 * have the tenant's events sent to them.
 */
export const actions: Authorization.Catalogue<"webhook-endpoint", Verb> = Authorization.catalogue({
  resource: "webhook-endpoint",
  entityType: WebhookEndpoint.ENTITY,
  verbs: [...verbs, "rotate", "reveal"],
});

type Id = WebhookEndpoint.WebhookEndpointId;
type Changed = Effect.Effect<WebhookEndpoint.WebhookEndpoint, CommandError, CallContext>;

/** The webhook endpoint service's methods. */
export interface Service extends Crud<WebhookEndpoint.WebhookEndpoint, Id> {
  /**
   * Creates a webhook endpoint, turned on, with a signing secret to give to
   * its receiver. A URL that the host doesn't allow (`./Destination`) is a
   * `ValidationError`.
   */
  readonly create: (
    input: WebhookEndpoint.CreateInput,
  ) => Effect.Effect<WebhookEndpoint.WithSecret, CommandError, CallContext>;
  /** Changes a webhook endpoint. */
  readonly update: (id: Id, input: WebhookEndpoint.UpdateInput, version?: number) => Changed;
  /** Turns an endpoint on, whatever turned it off. It gets what happens from now on. */
  readonly enable: (id: Id, version?: number) => Changed;
  /** Turns an endpoint off. */
  readonly disable: (id: Id, version?: number) => Changed;
  /**
   * Replaces an endpoint's signing secret. Until `overlap` has passed, its
   * webhooks are signed with both. A secret that was still in its own overlap
   * stops at once.
   */
  readonly rotateSecret: (
    id: Id,
    input?: WebhookEndpoint.RotateInput,
    version?: number,
  ) => Effect.Effect<WebhookEndpoint.WithSecret, CommandError, CallContext>;
  /** An endpoint's current signing secret. */
  readonly revealSecret: (
    id: Id,
  ) => Effect.Effect<
    Redacted.Redacted,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
}

/**
 * The {@link WebhookEndpoints} service.
 *
 * @example
 * ```ts
 * import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
 *
 * console.log(WebhookEndpoints.actions.action("create")); // "webhook-endpoint:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class WebhookEndpoints extends Context.Service<WebhookEndpoints, Service>()(
  "@effect-biz/webhooks/WebhookEndpoints/WebhookEndpoints",
) {}

/** What a provider writes of {@link WebhookEndpoints}. */
export type Implementation = Provider.Methods<Service>;

/** Refuses a URL that the host doesn't allow, without repeating it. */
const allowedUrl = Effect.fnUntraced(function* (url: string) {
  const allowed = yield* Destination.AllowedDestinations;
  yield* Effect.fromResult(Destination.parse(url, allowed)).pipe(
    Effect.mapError(({ message }) => BizError.invalid(["url"], message)),
  );
});

/**
 * The service over a provider's implementation: it checks the input and the
 * caller first, and a URL by the host's `Destination.AllowedDestinations`.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("WebhookEndpoints", authorize, provider),
      create: Effect.fn("WebhookEndpoints.create")(function* (raw) {
        const input = yield* validated(WebhookEndpoint.CreateInput, raw);
        yield* authorize("create", "*");
        yield* allowedUrl(input.url);
        return yield* provider.create(input);
      }),
      update: Effect.fn("WebhookEndpoints.update")(function* (id, raw, version) {
        const input = yield* validated(WebhookEndpoint.UpdateInput, raw);
        yield* authorize("update", id);
        if (input.url !== undefined) yield* allowedUrl(input.url);
        return yield* provider.update(id, input, version);
      }),
      enable: Effect.fn("WebhookEndpoints.enable")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.enable(id, version);
      }),
      disable: Effect.fn("WebhookEndpoints.disable")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.disable(id, version);
      }),
      rotateSecret: Effect.fn("WebhookEndpoints.rotateSecret")(function* (id, raw = {}, version) {
        const input = yield* validated(WebhookEndpoint.RotateInput, raw);
        yield* authorize("rotate", id);
        return yield* provider.rotateSecret(id, input, version);
      }),
      revealSecret: Effect.fn("WebhookEndpoints.revealSecret")(function* (id) {
        yield* authorize("reveal", id);
        return yield* provider.revealSecret(id);
      }),
    };
  });
