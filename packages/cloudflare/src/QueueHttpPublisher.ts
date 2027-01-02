/**
 * Sends forwarded events to a Cloudflare queue from outside Workers, over
 * Cloudflare's API: core's `EventPublisher`, for a route of `Forwarding`. In
 * a Worker, use `./QueuePublisher`, which needs no token.
 *
 * The messages, and what becomes of each, are as `./QueuePublisher` has them.
 * A token that Cloudflare doesn't accept, or a queue that doesn't exist, is
 * `Unavailable` too: it is the host's fault and not the event's.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import type * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as Credentials from "@distilled.cloud/cloudflare/Credentials";
import * as Retry from "@distilled.cloud/cloudflare/Retry";
import * as Queues from "@distilled.cloud/cloudflare/queues";
import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";
import { account } from "./internal/account.js";
import * as queueBatch from "./internal/queueBatch.js";

/** Which queue, besides whose it is. */
export interface QueueOptions {
  /** The queue's id, which is not its name. */
  readonly queueId: string;
  /** The queue's name in errors. Default `"Cloudflare Queues"`. */
  readonly service?: string;
}

/** Which queue, and the account and token to reach it with. */
export interface Options extends QueueOptions {
  /** The id of the Cloudflare account. */
  readonly accountId: string;
  /** An API token of it with the `Queues Edit` permission, and no other. */
  readonly apiToken: Redacted.Redacted;
}

/** Distilled's retries, switched off: the dispatcher sends an event again. */
const NO_RETRY = { while: () => false };

/** Whether Cloudflare refused what was sent, rather than who sent it or where. */
const failureOf = (error: Queues.BulkPushMessagesError): queueBatch.Failure =>
  Match.value(error).pipe(
    Match.tags({
      InvalidMessageBody: () => "refused" as const,
      BadRequest: () => "refused" as const,
      UnprocessableEntity: () => "refused" as const,
      UnknownCloudflareError: ({ code, status }) =>
        status === 413 || (code !== undefined && queueBatch.isRefusal(code))
          ? ("refused" as const)
          : ("unavailable" as const),
    }),
    Match.orElse(() => "unavailable" as const),
  );

/**
 * A publisher over Cloudflare's API, for `Forwarding.make`'s `publisher`. It
 * sends nothing until it is given an event, and doesn't retry, as the
 * dispatcher does. Neither the token nor Cloudflare's answer is in an error.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Redacted } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";
 * import * as QueueHttpPublisher from "@thomasfosterau/effect-biz-cloudflare/QueueHttpPublisher";
 *
 * const publisher = QueueHttpPublisher.make({
 *   accountId: "023e105f4ecef8ad9ca31a8372d0c353",
 *   queueId: "6e7d4f0c9b2a4f5d8c1e3a7b9d0f2c4e",
 *   apiToken: Redacted.make("an API token"),
 * });
 *
 * const program = Effect.map(publisher, (events) => typeof events.publish);
 * console.log(await Effect.runPromise(Effect.provide(program, FetchHttpClient.layer))); // function
 * ```
 */
export const make = ({
  accountId,
  queueId,
  apiToken,
  service = queueBatch.SERVICE,
}: Options): Effect.Effect<
  EventPublisher.EventPublisher["Service"],
  never,
  HttpClient.HttpClient
> =>
  Effect.map(HttpClient.HttpClient, (http) => {
    const credentials = Credentials.apiTokenCredentials({ apiToken });
    return queueBatch.publisher(service, (messages) =>
      Queues.bulkPushMessages({ accountId, queueId, messages: [...messages] }).pipe(
        Effect.tapError(({ _tag }) =>
          Effect.logWarning("Cloudflare did not take a batch of messages", {
            service,
            error: _tag,
          }),
        ),
        Effect.mapError(failureOf),
        Effect.provideService(Credentials.Credentials, Effect.succeed(credentials)),
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.provideService(Retry.Retry, NO_RETRY),
      ),
    );
  });

/** {@link make}, as the host's only `EventPublisher`. */
export const layer = (
  options: Options,
): Layer.Layer<EventPublisher.EventPublisher, never, HttpClient.HttpClient> =>
  Layer.effect(EventPublisher.EventPublisher, make(options));

/**
 * The same {@link layer}, with the account and its token read from
 * `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as it is built.
 */
export const layerConfig = (
  options: QueueOptions,
): Layer.Layer<EventPublisher.EventPublisher, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(account, ({ accountId, apiToken }) => layer({ ...options, accountId, apiToken })),
  );
