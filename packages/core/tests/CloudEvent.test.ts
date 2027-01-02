/// <reference types="vite-plus/client" />
/** Unit: the wire format and the consumer, over the in-memory inbox. */
import { expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { counterexample } from "../../../tests/properties.ts";
import * as BizError from "../src/BizError.ts";
import * as CloudEvent from "../src/CloudEvent.ts";
import * as DomainEvent from "../src/DomainEvent.ts";
import * as EventConsumer from "../src/EventConsumer.ts";
import * as Subscriber from "../src/Subscriber.ts";
import * as Tenancy from "../src/Tenancy.ts";
import * as UnitOfWork from "../src/UnitOfWork.ts";
import { OrderConfirmed, company, tenant } from "./events.fixtures.ts";

const isDefinition = (value: unknown): value is DomainEvent.Any =>
  Predicate.hasProperty(value, "decodePayload") && Predicate.hasProperty(value, "payload");

/** Every event that a module of core defines. */
const definitions = Array.flatMap(
  Record.values(import.meta.glob<Record<string, unknown>>("../src/*/*Event.ts", { eager: true })),
  (exports) => Array.filter(Record.values({ ...exports }), isDefinition),
);

const fields = {
  eventId: DomainEvent.EventId.make("00000000-0000-7000-8000-000000000001"),
  type: OrderConfirmed.type,
  version: 1,
  tenantId: tenant,
  companyId: Option.some(company),
  aggregate: new DomainEvent.AggregateRef({ kind: "Order", id: "o-1", version: 3 }),
  occurredAt: DateTime.makeUnsafe("2027-01-02T03:04:05.678Z"),
  actor: new DomainEvent.ActorRef({ kind: "user", id: "u-7" }),
  correlationId: "request-1",
  causationId: Option.none(),
  payload: { orderId: "o-1", lines: 2 },
};
const envelope = new DomainEvent.Envelope(fields);

/** An envelope as JSON text on the wire, and back. */
const overTheWire = (sent: DomainEvent.Envelope) =>
  Effect.succeed(CloudEvent.fromEnvelope(sent)).pipe(
    Effect.flatMap(Schema.encodeEffect(CloudEvent.CloudEventFromJson)),
    Effect.flatMap(Schema.decodeEffect(CloudEvent.CloudEventFromJson)),
    Effect.flatMap(CloudEvent.toEnvelope),
  );

it.effect("the JSON is a CloudEvent: lower-case attributes, and none that has no value", () =>
  Effect.gen(function* () {
    const json = yield* Schema.encodeEffect(CloudEvent.CloudEvent)(
      CloudEvent.fromEnvelope(envelope),
    );
    expect(json).toEqual({
      specversion: "1.0",
      id: "00000000-0000-7000-8000-000000000001",
      source: "effect-biz/test",
      type: "test.order.confirmed.v1",
      subject: "Order/o-1",
      time: "2027-01-02T03:04:05.678Z",
      datacontenttype: "application/json",
      data: { orderId: "o-1", lines: 2 },
      tenantid: tenant,
      companyid: company,
      correlationid: "request-1",
      aggregateversion: 3,
      actorkind: "user",
      actorid: "u-7",
    });
  }),
);

it.effect("any envelope comes back from the wire as it was", () =>
  Effect.gen(function* () {
    const failing = yield* counterexample(
      Arbitrary.schema(Schema.toType(DomainEvent.Envelope)),
      (sent) =>
        Effect.map(Effect.orDie(overTheWire(sent)), (received) => {
          expect(received).toEqual(sent);
          return true;
        }),
    );
    expect(failing).toEqual(Option.none());
  }),
);

it.effect("a kind that holds the separator, and its escape, comes back", () =>
  Effect.gen(function* () {
    const aggregate = new DomainEvent.AggregateRef({ kind: "a/b%2Fc", id: "x/y", version: 1 });
    const sent = new DomainEvent.Envelope({ ...fields, aggregate });
    expect((yield* overTheWire(sent)).aggregate).toEqual(aggregate);
  }),
);

/** Something of a definition's payload, encoded, sent and decoded: whether it is still the same. */
const survives = (definition: DomainEvent.Any) => {
  // Decimals are equal by value: 1e3 comes back as 1000.
  const same = Schema.toEquivalence(Schema.toType(definition.payload));
  const aggregate = { kind: "Any", id: "a-1", version: 1 };
  const { type, version } = definition;
  return (payload: typeof definition.payload.Type) =>
    definition.of({ aggregate, payload }).encoded.pipe(
      Effect.map(
        (encoded) => new DomainEvent.Envelope({ ...fields, type, version, payload: encoded }),
      ),
      Effect.flatMap(overTheWire),
      Effect.flatMap(definition.decode),
      Effect.map((received) => same(received.payload, payload)),
    );
};

it.effect.each(
  Array.map(definitions, (definition) => ({
    name: `${definition.type} v${definition.version}`,
    definition,
  })),
)("$name: a payload of every field's type comes back from the wire", ({ definition }) =>
  Effect.gen(function* () {
    const payloads = yield* Arbitrary.sampleEffect(
      Arbitrary.schema(Schema.toType(definition.payload)),
      { count: 20, size: 5, seed: 42, maxDiscards: 20_000 },
    );
    const outcomes = yield* Effect.forEach(payloads, survives(definition), { concurrency: 1 });
    expect(outcomes).toEqual(Array.map(payloads, () => true));
  }),
);

it.effect("a type with no version, or a subject that names no aggregate, is refused by name", () =>
  Effect.gen(function* () {
    const refusal = (changes: Partial<typeof CloudEvent.CloudEvent.Encoded>) =>
      Schema.encodeEffect(CloudEvent.CloudEvent)(CloudEvent.fromEnvelope(envelope)).pipe(
        Effect.flatMap((json) =>
          Schema.decodeEffect(CloudEvent.CloudEvent)({ ...json, ...changes }),
        ),
        Effect.flatMap((event) => Effect.flip(CloudEvent.toEnvelope(event))),
        Effect.map((error) => Array.map(error.issues, ({ path }) => path)),
      );
    expect(yield* refusal({ type: "test.order.confirmed" })).toEqual([["type"]]);
    expect(yield* refusal({ type: "test.order.confirmed.v0" })).toEqual([["type"]]);
    expect(yield* refusal({ type: "test.order.confirmed.v99999999999999999999" })).toEqual([
      ["type"],
    ]);
    expect(yield* refusal({ subject: "Order" })).toEqual([["subject"]]);
  }),
);

layer(Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory), { buildPerTest: true })(
  "EventConsumer",
  (it) => {
    /** A consumer that fails while `failures` is above zero, and the order ids it handled. */
    const make = (failures = 0) =>
      Effect.gen(function* () {
        const left = yield* Ref.make(failures);
        const handled = yield* Ref.make<ReadonlyArray<string>>([]);
        const consumer = yield* EventConsumer.make("test.consumer", [OrderConfirmed], (event) =>
          Effect.flatMap(
            Ref.getAndUpdate(left, (count) => count - 1),
            (count) =>
              count > 0
                ? Effect.fail(new BizError.Unavailable({ service: "warehouse" }))
                : Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
                    Ref.update(handled, Array.append(`${tenantId}/${event.payload.orderId}`)),
                  ),
          ),
        );

        return { consumer, handled };
      });
    /** The event as a transport hands it over, with some attributes changed or added. */
    const message = (changes: Record<string, Schema.Json> = {}) =>
      Schema.encodeEffect(CloudEvent.CloudEventFromJson)(CloudEvent.fromEnvelope(envelope)).pipe(
        Effect.flatMap(
          Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))),
        ),
        Effect.map((json) => ({ ...json, ...changes })),
      );
    const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

    it.effect(
      "handles an event that arrives twice once, and one that failed when it comes again",
      () =>
        Effect.gen(function* () {
          const { consumer, handled } = yield* make(1);
          const sent = yield* message({ traceparent: "a broker's own" });
          const failed = yield* Effect.flip(consumer.receive(sent));
          expect(failed).toMatchObject({
            _tag: "HandlingFailed",
            eventId: envelope.eventId,
            error: { tag: "Unavailable" },
          });
          expect(yield* consumer.receive(sent)).toBe("handled");
          expect(yield* consumer.receive(sent)).toBe("handled");
          expect(yield* Ref.get(handled)).toEqual([`${tenant}/o-1`]);
        }).pipe(Tenancy.withTenant(tenant)),
    );

    it.effect("refuses another tenant's event, unless it is told to believe the sender", () =>
      Effect.gen(function* () {
        const { consumer, handled } = yield* make();
        const sent = yield* message();
        const refused = yield* Effect.flip(consumer.receive(sent));
        expect(refused).toMatchObject({
          _tag: "ValidationError",
          issues: [{ path: ["tenantid"] }],
        });
        expect(yield* Ref.get(handled)).toEqual([]);
        expect(yield* consumer.receiveFromAnyTenant(sent)).toBe("handled");
        expect(yield* Ref.get(handled)).toEqual([`${tenant}/o-1`]);
      }).pipe(Tenancy.withTenant(other)),
    );

    it.effect("ignores a type it does not handle, and refuses what is no CloudEvent", () =>
      Effect.gen(function* () {
        const { consumer } = yield* make();
        const sent = yield* message({ type: "test.order.cancelled.v1" });
        expect(yield* consumer.receive(sent)).toBe("ignored");
        const refused = yield* Effect.flip(consumer.receive({ orderId: "o-1" }));
        expect(refused._tag).toBe("ValidationError");
      }).pipe(Tenancy.withTenant(tenant)),
    );
  },
);
