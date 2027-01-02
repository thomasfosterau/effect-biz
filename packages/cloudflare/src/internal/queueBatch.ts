/** What both queue publishers share: how events become messages, and how a batch that the queue refuses is narrowed down to the events at fault. */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";

/** A message as both the binding and the API take it: the event's structured JSON. */
export interface Message {
  readonly body: Schema.Json;
  readonly contentType: "json";
}

/** Why a queue did not take a batch: for what is in it, or for another reason that may pass. */
export type Failure = "refused" | "unavailable";

/** Sends one batch, which is within the queue's limits. */
export type Send = (messages: Array.NonEmptyReadonlyArray<Message>) => Effect.Effect<void, Failure>;

/** What the errors call the queue, unless the host names it. */
export const SERVICE = "Cloudflare Queues";

/**
 * Whether Cloudflare's error code is about the messages: 10203 to 10208 are
 * for their metadata, size, number and JSON.
 */
export const isRefusal = (code: number): boolean => code >= 10_203 && code <= 10_208;

/** The queue's limits, in its kilobytes of 1,000 bytes. */
const MAX_MESSAGE_BYTES = 128_000;
const MAX_BATCH_BYTES = 256_000;
const MAX_BATCH_MESSAGES = 100;

/** What the queue adds to a message, which counts towards its limits: "up to ~100 bytes". */
const METADATA_BYTES = 100;

/** Batches sent at once: a Worker has six connections, and the host needs some. */
const CONCURRENT_BATCHES = 3;

/** An event of a batch: its place there, its message, and the bytes that it takes of the queue's limits. */
interface Sized {
  readonly index: number;
  readonly message: Message;
  readonly bytes: number;
}

type Published = Result.Result<void, EventPublisher.PublishError>;

/** An event's place in the batch, and what became of it. */
type Settled = readonly [index: number, result: Published];

const byIndex = /* @__PURE__ */ Order.mapInput(Order.Number, ([index]: Settled) => index);

const encode = /* @__PURE__ */ Schema.encodeEffect(
  /* @__PURE__ */ Schema.toCodecJson(CloudEvent.CloudEvent),
);
const toText = /* @__PURE__ */ Schema.encodeSync(
  /* @__PURE__ */ Schema.fromJsonString(Schema.Json),
);
const utf8 = /* @__PURE__ */ new TextEncoder();

const sized = (event: CloudEvent.CloudEvent, index: number): Effect.Effect<Sized> =>
  Effect.map(Effect.orDie(encode(event)), (body) => ({
    index,
    message: { body, contentType: "json" },
    bytes: utf8.encode(toText(body)).byteLength + METADATA_BYTES,
  }));

/** Batches being filled: those that are full, and the last with its bytes. */
interface Filling {
  readonly full: ReadonlyArray<Array.NonEmptyReadonlyArray<Sized>>;
  readonly last: ReadonlyArray<Sized>;
  readonly bytes: number;
}

const nothing: Filling = { full: [], last: [], bytes: 0 };

const closed = ({ full, last }: Filling): Filling["full"] =>
  Array.isReadonlyArrayNonEmpty(last) ? Array.append(full, last) : full;

/** The messages in order, in batches that are filled one after another. */
const batchesOf = (messages: ReadonlyArray<Sized>): Filling["full"] =>
  closed(
    Array.reduce(messages, nothing, (filling, message): Filling => {
      const { full, last, bytes } = filling;
      return last.length === MAX_BATCH_MESSAGES || bytes + message.bytes > MAX_BATCH_BYTES
        ? { full: closed(filling), last: [message], bytes: message.bytes }
        : { full, last: Array.append(last, message), bytes: bytes + message.bytes };
    }),
  );

const rejected = (reason: string): Published =>
  Result.fail(new EventPublisher.EventRejected({ reason }));

/**
 * Sends a batch. The queue takes all of a batch or none, so one that it
 * refuses is sent again in halves until only the events at fault are left.
 */
const sendBatch = (
  service: string,
  send: Send,
  batch: Array.NonEmptyReadonlyArray<Sized>,
): Effect.Effect<ReadonlyArray<Settled>> => {
  const all = (result: Published): ReadonlyArray<Settled> =>
    Array.map(batch, ({ index }) => [index, result] as const);

  return Effect.matchEffect(send(Array.map(batch, ({ message }) => message)), {
    onSuccess: () => Effect.succeed(all(Result.succeed(undefined))),
    onFailure: (failure): Effect.Effect<ReadonlyArray<Settled>> => {
      if (failure === "unavailable") {
        return Effect.succeed(all(Result.fail(new BizError.Unavailable({ service }))));
      }
      const [left, right] = Array.splitAt(batch, Math.ceil(batch.length / 2));
      return Array.isReadonlyArrayNonEmpty(left) && Array.isReadonlyArrayNonEmpty(right)
        ? Effect.zipWith(
            sendBatch(service, send, left),
            sendBatch(service, send, right),
            (first, second) => [...first, ...second],
          )
        : Effect.succeed(all(rejected(`${service} refused the message`)));
    },
  });
};

/** A publisher over whatever sends a batch to a queue. `service` names the queue in errors. */
export const publisher = (
  service: string,
  send: Send,
): EventPublisher.EventPublisher["Service"] => ({
  publish: (events) =>
    Effect.gen(function* () {
      const messages = yield* Effect.forEach(events, sized, { concurrency: 1 });
      const [sendable, tooLarge] = Array.partition(messages, (message) =>
        message.bytes > MAX_MESSAGE_BYTES ? Result.fail(message) : Result.succeed(message),
      );
      const sent = yield* Effect.forEach(
        batchesOf(sendable),
        (batch) => sendBatch(service, send, batch),
        { concurrency: CONCURRENT_BATCHES },
      );

      const refused = Array.map(tooLarge, ({ index, bytes }): Settled => [
        index,
        rejected(`${bytes} bytes is more than a Cloudflare queue takes`),
      ]);
      return Array.map(
        Array.sort(Array.appendAll(refused, Array.flatten(sent)), byIndex),
        ([, result]) => result,
      );
    }),
});
