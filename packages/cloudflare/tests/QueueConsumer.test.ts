/** Integration: a simulated batch through core's consumers, with the in-memory inbox. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
import * as EventConsumer from "@thomasfosterau/effect-biz/EventConsumer";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as QueueConsumer from "../src/QueueConsumer.ts";
import { eventOf, OrderConfirmed, tenant } from "./events.fixtures.ts";

const encode = Schema.encodeSync(CloudEvent.CloudEvent);

/** A batch of messages with these bodies, and how each was settled. */
const batchOf = (bodies: ReadonlyArray<unknown>, attempts = 1) => {
  const settled: Array<string> = [];
  const messages = bodies.map((body, index): QueueConsumer.QueueMessage => ({
    id: `m-${index}`,
    body,
    attempts,
    ack: () => void settled.push(`m-${index} ack`),
    retry: (options) => void settled.push(`m-${index} retry ${options?.delaySeconds ?? "-"}`),
  }));
  return { settled, batch: { queue: "events", messages } };
};

/** A consumer that logs each order, and fails on `failing` the first `failures` times. */
const logging = (name: string, failing = "", failures = 0) =>
  Effect.gen(function* () {
    const orders = yield* Ref.make<ReadonlyArray<string>>([]);
    const left = yield* Ref.make(failures);
    const consumer = yield* EventConsumer.make(name, [OrderConfirmed], ({ payload }) =>
      Ref.getAndUpdate(left, (count) => (payload.orderId === failing ? count - 1 : count)).pipe(
        Effect.filterOrFail(
          (count) => payload.orderId !== failing || count <= 0,
          () => new BizError.Unavailable({ service: "stock" }),
        ),
        Effect.andThen(Ref.update(orders, Array.append(payload.orderId))),
      ),
    );

    return { consumer, orders: Ref.get(orders) };
  });

const consumers = Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory);

layer(consumers, { buildPerTest: true })("QueueConsumer", (it) => {
  it.effect("settles each message of a batch on its own, and handles a repeat once", () =>
    Effect.gen(function* () {
      const { consumer, orders } = yield* logging("pick", "o-2", 1);
      const [first, second, third] = [eventOf("o-1"), eventOf("o-2"), eventOf("o-3")].map((event) =>
        encode(event),
      );
      const { batch, settled } = batchOf([first, first, second, { hello: "world" }, third]);
      expect(yield* QueueConsumer.receiveFromAnyTenant(batch, [consumer])).toEqual({
        acknowledged: 3,
        retried: 1,
        unreadable: 1,
      });
      expect(settled).toEqual(["m-0 ack", "m-1 ack", "m-2 retry 5", "m-3 retry -", "m-4 ack"]);

      const again = batchOf([second], 2);
      yield* QueueConsumer.receiveFromAnyTenant(again.batch, [consumer]);
      expect(again.settled).toEqual(["m-0 ack"]);
      expect(yield* orders).toEqual(["o-1", "o-3", "o-2"]);
    }),
  );

  it.effect("brings a message back for the consumer that failed, and not for the others", () =>
    Effect.gen(function* () {
      const failing = yield* logging("pick", "o-1", 1);
      const working = yield* logging("mail");
      const event = encode(eventOf("o-1"));
      const both = [failing.consumer, working.consumer];
      const { batch, settled } = batchOf([event]);
      yield* QueueConsumer.receiveFromAnyTenant(batch, both);
      expect(settled).toEqual(["m-0 retry 5"]);
      expect(yield* working.orders).toEqual(["o-1"]);

      const again = batchOf([event], 2);
      yield* QueueConsumer.receiveFromAnyTenant(again.batch, both);
      expect(again.settled).toEqual(["m-0 ack"]);
      expect(yield* failing.orders).toEqual(["o-1"]);
      expect(yield* working.orders).toEqual(["o-1"]);
    }),
  );

  it.effect("handles no other tenant's event unless it is told to believe the sender", () =>
    Effect.gen(function* () {
      const { consumer, orders } = yield* logging("pick");
      const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");
      const event = encode(eventOf("o-1"));
      const refused = batchOf([event]);
      yield* QueueConsumer.receive(refused.batch, [consumer]).pipe(Tenancy.withTenant(other));
      expect(refused.settled).toEqual(["m-0 retry -"]);
      expect(yield* orders).toEqual([]);

      const own = batchOf([event]);
      yield* QueueConsumer.receive(own.batch, [consumer]).pipe(Tenancy.withTenant(tenant));
      expect(own.settled).toEqual(["m-0 ack"]);
    }),
  );

  it.effect.each([
    { attempts: 3, delay: 20 },
    { attempts: 100, delay: 3600 },
  ])("waits $delay seconds after delivery $attempts", ({ attempts, delay }) =>
    Effect.gen(function* () {
      const { consumer } = yield* logging("pick", "o-1", 1);
      const { batch, settled } = batchOf([encode(eventOf("o-1"))], attempts);
      yield* QueueConsumer.receiveFromAnyTenant(batch, [consumer]);
      expect(settled).toEqual([`m-0 retry ${delay}`]);
    }),
  );

  it.effect.each([
    { name: "has a defect", receive: Effect.die(new TypeError("bug")), settled: ["m-0 retry 5"] },
    { name: "is interrupted", receive: Effect.interrupt, settled: [] },
  ])("never acknowledges a message whose consumer $name", ({ receive, settled: expected }) =>
    Effect.gen(function* () {
      const consumer = {
        ...(yield* logging("pick")).consumer,
        receiveFromAnyTenant: () => receive,
      };
      const { batch, settled } = batchOf([encode(eventOf("o-1"))]);
      yield* Effect.exit(QueueConsumer.receiveFromAnyTenant(batch, [consumer]));
      expect(settled).toEqual(expected);
    }),
  );

  it.effect("never asks for a longer wait than Cloudflare takes, or part of a second", () =>
    Effect.gen(function* () {
      const { consumer } = yield* logging("pick", "o-1", 2);
      const { batch, settled } = batchOf([encode(eventOf("o-1"))]);
      const receive = (retryDelay: () => "2 days" | "1500 millis") =>
        QueueConsumer.receiveFromAnyTenant(batch, [consumer], { retryDelay });
      yield* receive(() => "2 days");
      yield* receive(() => "1500 millis");
      expect(settled).toEqual(["m-0 retry 86400", "m-0 retry 2"]);
    }),
  );
});
