/** Integration: routes through the dispatcher and the in-memory outbox, to a publisher that is a stand-in. */
import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import * as Actor from "../src/Actor.ts";
import * as BizError from "../src/BizError.ts";
import type * as CloudEvent from "../src/CloudEvent.ts";
import * as Dispatcher from "../src/Dispatcher.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as EventPublisher from "../src/EventPublisher.ts";
import * as EventRecorder from "../src/EventRecorder.ts";
import * as Forwarding from "../src/Forwarding.ts";
import * as PersonalData from "../src/PersonalData.ts";
import * as Tenancy from "../src/Tenancy.ts";
import {
  OrderConfirmed,
  StockReserved,
  confirm,
  eventsLayer,
  outbox,
  tenant,
} from "./events.fixtures.ts";

const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

const as =
  (tenantId: Tenancy.TenantId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Tenancy.withTenant(tenantId), Actor.withActor(Actor.system("test")));

const unavailable = new BizError.Unavailable({ service: "queue" });

type Publisher = EventPublisher.EventPublisher["Service"];
type Published = Effect.Success<ReturnType<Publisher["publish"]>>;

/** An event as a log line: its aggregate, and that aggregate's version. */
const lineOf = (event: CloudEvent.CloudEvent): string =>
  `${event.subject}@${event.aggregateversion}`;

/** A publisher that logs its batches, and answers the nth of them by `answer`. */
const fake = (
  answer: (
    events: ReadonlyArray<CloudEvent.CloudEvent>,
    batch: number,
  ) => Effect.Effect<Published, EventPublisher.PublishError> = (events) =>
    Effect.succeed(Array.map(events, () => Result.succeed(undefined))),
) =>
  Effect.map(Ref.make<ReadonlyArray<ReadonlyArray<CloudEvent.CloudEvent>>>([]), (batches) => ({
    batches: Effect.map(Ref.get(batches), Array.map(Array.map(lineOf))),
    sent: Effect.map(Ref.get(batches), Array.flatten),
    publisher: {
      publish: (events: ReadonlyArray<CloudEvent.CloudEvent>) =>
        Effect.flatMap(
          Ref.modify(batches, (all) => [all.length + 1, Array.append(all, events)]),
          (batch) => answer(events, batch),
        ),
    },
  }));

const deadLetters = Effect.map(
  Effect.flatMap(outbox, (box) => box.deadLetters),
  Array.map(({ envelope, error, attempts }) => [envelope.aggregate.id, error.tag, attempts]),
);

layer(eventsLayer, { buildPerTest: true })("Forwarding", (it) => {
  it.effect("keeps each aggregate's order through a failure and its retry", () =>
    Effect.gen(function* () {
      const { publisher, batches } = yield* fake((events, batch) =>
        Effect.succeed(
          Array.map(events, (event) =>
            batch === 1 && event.subject === "Order/o-1"
              ? Result.fail(unavailable)
              : Result.succeed(undefined),
          ),
        ),
      );
      const route = yield* Forwarding.make("forward", { publisher, events: [OrderConfirmed] });
      const dispatcher = yield* Dispatcher.make([route]);
      yield* Effect.all(
        [confirm("o-1", 1), confirm("o-1", 2), confirm("o-2", 1), confirm("o-2", 2)],
        { concurrency: 1 },
      ).pipe(as(tenant));
      yield* dispatcher.drain;
      expect(yield* batches).toEqual([["Order/o-1@1", "Order/o-2@1"], ["Order/o-2@2"]]);
      yield* TestClock.adjust("1 second");
      yield* dispatcher.drain;
      expect(Array.drop(yield* batches, 2)).toEqual([["Order/o-1@1"], ["Order/o-1@2"]]);
    }),
  );

  it.effect("gives a rejected event up at once, and the rest of its batch is delivered", () =>
    Effect.gen(function* () {
      const { publisher } = yield* fake((events) =>
        Effect.succeed(
          Array.map(events, (event) =>
            event.subject === "Order/o-1"
              ? Result.fail(new EventPublisher.EventRejected({ reason: "Too large" }))
              : Result.succeed(undefined),
          ),
        ),
      );
      const route = yield* Forwarding.make("forward", { publisher, events: [OrderConfirmed] });
      const dispatcher = yield* Dispatcher.make([route]);
      yield* as(tenant)(Effect.andThen(confirm("o-1"), confirm("o-2")));
      expect(yield* dispatcher.runOnce).toEqual({ claimed: 2, dispatched: 1, retried: 0, dead: 1 });
      expect(yield* deadLetters).toEqual([["o-1", "EventRejected", 1]]);
    }),
  );

  it.effect.each([
    { name: "is down", answer: Effect.fail(unavailable) },
    { name: "has a defect", answer: Effect.die(new TypeError("secret")) },
    { name: "answers for too few", answer: Effect.succeed([]) },
    { name: "never answers", answer: Effect.never },
  ])("sends a batch again when the publisher $name", ({ answer }) =>
    Effect.gen(function* () {
      const { publisher, batches } = yield* fake((events, batch) =>
        batch === 1 ? answer : Effect.succeed(Array.map(events, () => Result.succeed(undefined))),
      );
      const route = yield* Forwarding.make("forward", {
        publisher,
        events: [OrderConfirmed],
        timeout: "3 seconds",
      });
      const dispatcher = yield* Dispatcher.make([route]);
      yield* as(tenant)(Effect.andThen(confirm("o-1"), confirm("o-2")));
      const first = yield* Effect.forkChild(dispatcher.runOnce);
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(first)).toMatchObject({ claimed: 2, retried: 2 });
      yield* TestClock.adjust("1 second");
      expect(yield* dispatcher.runOnce).toMatchObject({ claimed: 2, dispatched: 2 });
      expect(Array.length(yield* batches)).toBe(2);
    }),
  );

  it.effect("sends a tenant only what it wants, and waits when that cannot be read", () =>
    Effect.gen(function* () {
      const { publisher, sent } = yield* fake();
      const reads = yield* Ref.make(0);
      const route = yield* Forwarding.make("forward", {
        publisher,
        events: [OrderConfirmed, StockReserved],
        tenantTypes: Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          tenantId === tenant
            ? Effect.succeed(["test.stock.*"])
            : Effect.flatMap(
                Ref.getAndUpdate(reads, (count) => count + 1),
                (count) => (count === 0 ? Effect.fail(unavailable) : Effect.succeed(["*"])),
              ),
        ),
      });
      const dispatcher = yield* Dispatcher.make([route]);
      yield* as(tenant)(confirm("o-1"));
      yield* as(other)(confirm("o-2"));
      // The first tenant's is settled without being sent; the second's waits.
      expect(yield* dispatcher.drain).toEqual({ claimed: 2, dispatched: 1, retried: 1, dead: 0 });
      expect(yield* sent).toEqual([]);
      yield* TestClock.adjust("1 second");
      yield* dispatcher.drain;
      expect(Array.map(yield* sent, ({ subject }) => subject)).toEqual(["Order/o-2"]);
    }),
  );

  const First = DomainEvent.make("test.contact.added", Schema.Struct({ email: Schema.String }));
  const Contact = Schema.Struct({
    id: Schema.String,
    email: Schema.String.pipe(PersonalData.annotate("contact")),
  });
  const Added = DomainEvent.evolve(First, Contact, ({ email }) => ({ id: "old", email }));

  it.effect("sends the version the route knows, without what is personal or unknown", () =>
    Effect.gen(function* () {
      const email = "jane@example.com";
      const { publisher, sent } = yield* fake();
      const plain = yield* Forwarding.make("plain", { publisher, events: [Added] });
      const revealing = yield* Forwarding.make("revealing", {
        publisher,
        events: [Added],
        reveal: ["contact"],
      });
      const aggregate = { kind: "Contact", id: "c-1", version: 1 };
      const Newer = DomainEvent.evolve(
        First,
        Schema.Struct({ ...Contact.fields, phone: Schema.String }),
        ({ email: known }) => ({ id: "old", email: known, phone: "" }),
      );
      yield* Effect.andThen(
        EventRecorder.record(First.of({ aggregate, payload: { email } })),
        EventRecorder.record(Newer.of({ aggregate, payload: { id: "c-1", email, phone: "1" } })),
      ).pipe(as(tenant));
      yield* Effect.flatMap(Dispatcher.make([plain]), ({ drain }) => drain);
      yield* Effect.flatMap(Dispatcher.make([revealing]), ({ drain }) => drain);
      expect(Array.map(yield* sent, ({ type, data }) => [type, data])).toEqual([
        ["test.contact.added.v2", { id: "old", email: null }],
        ["test.contact.added.v2", { id: "c-1", email: null }],
        ["test.contact.added.v2", { id: "old", email }],
        ["test.contact.added.v2", { id: "c-1", email }],
      ]);
    }),
  );

  it.effect("keeps an event that it cannot read from holding up its batch", () =>
    Effect.gen(function* () {
      const { publisher, batches } = yield* fake();
      const route = yield* Forwarding.make("forward", {
        publisher,
        events: [First, OrderConfirmed],
      });
      const dispatcher = yield* Dispatcher.make([route], { maxAttempts: 1 });
      const aggregate = { kind: "Contact", id: "c-1", version: 1 };
      yield* as(tenant)(
        EventRecorder.record(Added.of({ aggregate, payload: { id: "c-1", email: "x" } })),
      );
      yield* as(tenant)(confirm("o-1"));
      expect(yield* dispatcher.drain).toEqual({ claimed: 2, dispatched: 1, retried: 0, dead: 1 });
      expect(yield* batches).toEqual([["Order/o-1@1"]]);
      expect(yield* deadLetters).toEqual([["c-1", "ValidationError", 1]]);
    }),
  );
});

it.effect("chooses by pattern, and a pattern that chooses nothing is a defect", () =>
  Effect.gen(function* () {
    const { publisher } = yield* fake();
    const events = [OrderConfirmed, StockReserved];
    const route = yield* Forwarding.make("forward", { publisher, events, types: ["*.reserved"] });
    expect(route.types).toEqual([StockReserved.type]);
    const exit = yield* Effect.exit(
      Forwarding.make("forward", { publisher, events, types: ["*", "sales.*"] }),
    );
    const defect = Exit.match(exit, {
      onSuccess: () => Option.none(),
      onFailure: (cause) => Option.some(Cause.squash(cause)),
    });
    expect(Option.getOrNull(defect)).toMatchObject({
      _tag: "ValidationError",
      issues: [{ message: "forward forwards no event that matches sales.*" }],
    });
  }),
);

it.effect.each([
  ["sales.order.confirmed", "sales.order.confirmed", true],
  ["sales.order", "sales.order.confirmed", false],
  ["*", "sales.order.confirmed", true],
  ["sales.*", "sales.order.confirmed", true],
  ["sales.*", "presales.order.confirmed", false],
  ["*.confirmed", "sales.order.confirmed", true],
  ["*.order.*", "sales.order.confirmed", true],
  ["sales.*.*d", "sales.order.confirmed", true],
  ["*order*order*", "sales.order.confirmed", false],
  // The ends may not overlap.
  ["ab*ba", "aba", false],
  ["a.c", "abc", false],
  ["", "sales.order.confirmed", false],
] as const)("the pattern %s on %s: %s", ([pattern, type, expected]) =>
  Effect.sync(() => {
    expect(Forwarding.matches(pattern, type)).toBe(expected);
  }),
);
