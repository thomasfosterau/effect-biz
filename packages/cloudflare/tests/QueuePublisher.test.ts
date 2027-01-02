/** Unit: both queue publishers' batches and their answers, over a stand-in binding and a stubbed `fetch`. */
import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";
import * as QueueHttpPublisher from "../src/QueueHttpPublisher.ts";
import * as QueuePublisher from "../src/QueuePublisher.ts";
import { jsonResponse, reachableFrom, stubFetch, throwing } from "../../../tests/stubs.ts";
import { eventOf } from "./events.fixtures.ts";

type Publisher = EventPublisher.EventPublisher["Service"];

const decodeEvent = Schema.decodeUnknownSync(CloudEvent.CloudEvent);

/** The subjects of a batch's orders. */
const idsOf = (messages: Iterable<QueuePublisher.Message>): ReadonlyArray<string> =>
  Array.map(Array.fromIterable(messages), ({ body }) => decodeEvent(body).subject);

/** A binding that logs its batches, and throws what `answer` gives for one. */
const binding = (answer: (ids: ReadonlyArray<string>) => Option.Option<Error> = Option.none) => {
  const batches: Array<ReadonlyArray<string>> = [];
  const queue: QueuePublisher.QueueBinding = {
    sendBatch: async (messages) => {
      const ids = idsOf(messages);
      const error = answer(ids);
      if (Option.isSome(error)) throw error.value;
      batches.push(ids);
    },
  };
  return { batches, publisher: QueuePublisher.make(queue) };
};

/** The error, for a batch with the subject in it. */
const failsOn = (subject: string, error: Error) => (ids: ReadonlyArray<string>) =>
  ids.includes(subject) ? Option.some(error) : Option.none();

/** Each answer as a word: `sent`, or the failure's tag. */
const publish = (publisher: Publisher, events: Parameters<Publisher["publish"]>[0]) =>
  Effect.map(
    publisher.publish(events),
    Array.map(Result.match({ onSuccess: () => "sent", onFailure: ({ _tag }) => _tag })),
  );

const KB = 1000;

describe("QueuePublisher", () => {
  it.effect("splits what is over 100 messages", () =>
    Effect.gen(function* () {
      const { batches, publisher } = binding();
      const events = Array.makeBy(201, (index) => eventOf(`o-${index}`));
      expect(yield* publish(publisher, events)).toEqual(Array.makeBy(201, () => "sent"));
      expect(batches.map(({ length }) => length)).toEqual([100, 100, 1]);
      expect(batches.flat()).toEqual(events.map(({ subject }) => subject));
    }),
  );

  it.effect("splits what is over 256 KB, counted in bytes and not characters", () =>
    Effect.gen(function* () {
      const { batches, publisher } = binding();
      // 90 KB each, as `é` is two bytes: two fit in a batch, and three don't.
      const events = Array.makeBy(3, (index) => eventOf(`o-${index}`, "é".repeat(45 * KB)));
      yield* publish(publisher, events);
      expect(batches.map(({ length }) => length)).toEqual([2, 1]);
    }),
  );

  it.effect("rejects an event over 128 KB without sending it, and sends the others", () =>
    Effect.gen(function* () {
      const { batches, publisher } = binding();
      const large = eventOf("o-2", "é".repeat(64 * KB));
      expect(yield* publish(publisher, [eventOf("o-1"), large, eventOf("o-3")])).toEqual([
        "sent",
        "EventRejected",
        "sent",
      ]);
      expect(batches).toEqual([["Order/o-1", "Order/o-3"]]);
    }),
  );

  it.effect("rejects only the event at fault when the queue refuses a batch", () =>
    Effect.gen(function* () {
      const { batches, publisher } = binding(
        failsOn("Order/o-3", new Error("Queue sendBatch failed: too big (10204)")),
      );
      const events = Array.makeBy(5, (index) => eventOf(`o-${index + 1}`));
      expect(yield* publish(publisher, events)).toEqual([
        "sent",
        "sent",
        "EventRejected",
        "sent",
        "sent",
      ]);
      expect(batches.flat().toSorted()).toEqual([
        "Order/o-1",
        "Order/o-2",
        "Order/o-4",
        "Order/o-5",
      ]);
    }),
  );

  it.effect.each([
    { name: "overloaded", error: new Error("Queue is overloaded (10250)") },
    { name: "unknown", error: new Error("Network connection lost.") },
  ])("has a batch sent again, whole, after an error that is $name", ({ error }) =>
    Effect.gen(function* () {
      let calls = 0;
      const { publisher } = binding(() => {
        calls += 1;
        return Option.some(error);
      });
      expect(yield* publish(publisher, [eventOf("o-1"), eventOf("o-2")])).toEqual([
        "Unavailable",
        "Unavailable",
      ]);
      expect(calls).toBe(1);
    }),
  );

  it.effect("answers for each batch on its own", () =>
    Effect.gen(function* () {
      const { publisher } = binding(failsOn("Order/o-0", new Error("down")));
      const answers = yield* publish(
        publisher,
        Array.makeBy(101, (index) => eventOf(`o-${index}`)),
      );
      expect(answers.slice(99)).toEqual(["Unavailable", "sent"]);
    }),
  );
});

/** The body of a request, with each event as a receiver reads it. */
const Sent = Schema.fromJsonString(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ body: CloudEvent.CloudEvent, content_type: Schema.String }),
    ),
  }),
);

const TOKEN = "cf_not_a_real_token";

/** The publisher over Cloudflare's API, whose answers are `answer`'s. */
const overHttp = (answer: () => Response) => {
  const stub = stubFetch(answer);
  const layer = QueueHttpPublisher.layer({
    accountId: "account-1",
    queueId: "queue-1",
    apiToken: Redacted.make(TOKEN),
  });
  return {
    calls: stub.calls,
    publisher: Effect.map(Layer.build(Layer.provide(layer, stub.http)), (built) =>
      Context.get(built, EventPublisher.EventPublisher),
    ),
  };
};

const failure = (status: number, code: number, message = "No") =>
  jsonResponse(status, {
    success: false,
    errors: [{ code, message }],
    messages: [],
    result: null,
  });

describe("QueueHttpPublisher", () => {
  it.effect("sends a batch as Cloudflare's API takes it", () =>
    Effect.gen(function* () {
      const { calls, publisher } = overHttp(() =>
        jsonResponse(200, { success: true, errors: [], messages: [], result: {} }),
      );
      const event = eventOf("o-1", "two words");
      expect(yield* publish(yield* publisher, [event])).toEqual(["sent"]);
      const [call] = calls;
      expect(call?.method).toBe("POST");
      expect(call?.url.href).toBe(
        "https://api.cloudflare.com/client/v4/accounts/account-1/queues/queue-1/messages/batch",
      );
      expect(call?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      // The body must be what `CloudEvent` decodes: Distilled renames the members of some inputs.
      const sent = yield* Schema.decodeUnknownEffect(Sent)(call?.body);
      expect(sent.messages).toEqual([{ body: event, content_type: "json" }]);
    }),
  );

  it.effect.each([
    { name: "a message's size", response: () => failure(400, 10_204), answer: "EventRejected" },
    {
      name: "a message's size, under status 200",
      response: () => failure(200, 10_204),
      answer: "EventRejected",
    },
    { name: "the request's JSON", response: () => failure(400, 10_207), answer: "EventRejected" },
    {
      name: "the request's size",
      response: () => new Response("too large", { status: 413 }),
      answer: "EventRejected",
    },
    { name: "the token", response: () => failure(403, 10_000), answer: "Unavailable" },
    { name: "a queue not found", response: () => failure(404, 10_104), answer: "Unavailable" },
    { name: "the queue's id", response: () => failure(400, 10_107), answer: "Unavailable" },
    { name: "its rate", response: () => failure(429, 10_250), answer: "Unavailable" },
    { name: "its own fault", response: () => failure(500, 15_000), answer: "Unavailable" },
    {
      name: "a lost connection",
      response: () => throwing(new TypeError("fetch failed")),
      answer: "Unavailable",
    },
  ])("answers $answer for a failure over $name, after one request", ({ response, answer }) =>
    Effect.gen(function* () {
      const { calls, publisher } = overHttp(response);
      expect(yield* publish(yield* publisher, [eventOf("o-1")])).toEqual([answer]);
      expect(calls).toHaveLength(1);
    }),
  );

  it.effect("keeps the token and Cloudflare's answer out of its errors", () =>
    Effect.gen(function* () {
      const { publisher } = overHttp(() => failure(400, 10_204, "customer jane@example.com"));
      const [result] = yield* (yield* publisher).publish([eventOf("o-1")]);
      const error = yield* Effect.flip(Effect.fromResult(result ?? Result.succeed(undefined)));
      const { strings } = reachableFrom(error);
      expect(strings.filter((text) => text.includes(TOKEN) || text.includes("jane"))).toEqual([]);
    }),
  );
});
