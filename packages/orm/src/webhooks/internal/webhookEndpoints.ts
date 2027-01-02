/** What `WebhookEndpoints` does, over its table and the host's store of secrets. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as WebhookEndpointEvent from "@thomasfosterau/effect-biz/webhooks/WebhookEndpointEvent";
import type * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as WebhookSignature from "@thomasfosterau/effect-biz/WebhookSignature";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { keptSecrets } from "../../internal/keptSecrets.js";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

/** The secrets once `reference` is the one in use, and those that no longer sign. */
const rotated = (
  { current, previous }: WebhookEndpoint.Secrets,
  reference: SecretStore.SecretRef,
  overlap: Duration.Duration,
  now: DateTime.Utc,
) => {
  const overlaps = Duration.isGreaterThan(overlap, Duration.zero);
  return {
    secrets: {
      current: reference,
      previous: overlaps
        ? Option.some({ reference: current, until: DateTime.addDuration(now, overlap) })
        : Option.none(),
    },
    unused: [
      ...Option.toArray(Option.map(previous, (old) => old.reference)),
      ...(overlaps ? [] : [current]),
    ],
  };
};

/** What `WebhookEndpoints` calls. */
export const webhookEndpoints = Effect.fnUntraced(function* () {
  const tools = yield* lifecycleTools;
  const secrets = yield* SecretStore.SecretStore;
  const kept = keptSecrets("A webhook signing secret", secrets, tools.ids);
  const repository = yield* Repository.make({
    table: (yield* tables).webhookEndpoints,
    entity: Entity.make(WebhookEndpoint.ENTITY, WebhookEndpoint.WebhookEndpoint),
    filterable: { description: "text", status: "text" },
    searchable: ["description"],
  });
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: WebhookEndpoint.ENTITY,
    repository,
    events: WebhookEndpointEvent,
    payload: WebhookEndpointEvent.payloadOf,
  });
  /** Turns an endpoint on or off; one that is so already stays as it is. */
  const turn =
    (
      status: WebhookEndpoint.Status,
      event: typeof WebhookEndpointEvent.Enabled | typeof WebhookEndpointEvent.Disabled,
    ) =>
    (id: WebhookEndpoint.WebhookEndpointId, version?: number) =>
      change(
        id,
        Option.fromUndefinedOr(version),
        (current) =>
          current.status === status
            ? Effect.succeed(current)
            : Effect.map(
                DateTime.now,
                (now) =>
                  new WebhookEndpoint.WebhookEndpoint(
                    patched(current, {
                      status,
                      enabledAt: status === "enabled" ? now : current.enabledAt,
                    }),
                  ),
              ),
        event,
      );
  const implementation: WebhookEndpoints.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const secret = yield* WebhookSignature.generateSecret;
      const id = yield* generate(WebhookEndpoint.WebhookEndpointId);
      const audit = yield* Audit.created;
      const endpoint = yield* kept.keep(secret, (current) =>
        transact(
          insert(
            new WebhookEndpoint.WebhookEndpoint({
              id,
              ...input,
              status: "enabled",
              enabledAt: audit.createdAt,
              secrets: { current, previous: Option.none() },
              audit,
            }),
          ),
        ),
      );

      return { endpoint, secret };
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new WebhookEndpoint.WebhookEndpoint(patched(current, input))),
      ),
    enable: turn("enabled", WebhookEndpointEvent.Enabled),
    disable: turn("disabled", WebhookEndpointEvent.Disabled),
    rotateSecret: Effect.fnUntraced(function* (id, { overlap = Duration.days(1) } = {}, version) {
      const secret = yield* WebhookSignature.generateSecret;
      const now = yield* DateTime.now;
      const { endpoint, unused } = yield* kept.keep(secret, (reference) =>
        transact(
          Effect.gen(function* () {
            const current = yield* repository.get(id);
            const next = rotated(current.secrets, reference, overlap, now);
            const changed = yield* change(
              id,
              Option.fromUndefinedOr(version),
              () =>
                Effect.succeed(
                  new WebhookEndpoint.WebhookEndpoint(patched(current, { secrets: next.secrets })),
                ),
              WebhookEndpointEvent.SecretRotated,
            );

            return { endpoint: changed, unused: next.unused };
          }),
        ),
      );
      yield* kept.drop(unused);

      return { endpoint, secret };
    }),
    revealSecret: Effect.fnUntraced(function* (id) {
      const endpoint = yield* repository.get(id);
      return yield* Effect.flatMap(
        secrets.get(endpoint.secrets.current),
        Effect.fromOption(() => new BizError.NotFound({ entity: WebhookEndpoint.ENTITY, id })),
      );
    }),
  };

  return {
    implementation,
    endpoints: repository,
    /** Turns an endpoint off after what its deliveries came to, unless a person did already. */
    turnOff: Effect.fnUntraced(function* (
      id: WebhookEndpoint.WebhookEndpointId,
      status: "failing" | "gone",
    ) {
      if (WebhookEndpoint.isOn(yield* repository.get(id))) {
        yield* turn(status, WebhookEndpointEvent.Disabled)(id);
      }
    }),
  };
});
