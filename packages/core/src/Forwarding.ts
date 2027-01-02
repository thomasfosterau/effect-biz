/**
 * Forwarding: which domain events leave the process, and through which
 * `./EventPublisher`.
 *
 * A route ({@link make}) is a `Subscriber`, so it joins the host's others in
 * the `./Dispatcher` and gets what they get: an event is forwarded only once
 * its command has committed, at least once, in order for each aggregate, and
 * with the same retries, backoff and dead letters. Two things differ:
 *
 * - a round's events for a route are published as one batch;
 * - an event that the receiver rejects (`EventPublisher.EventRejected`) is a
 *   dead letter at once.
 *
 * There is no inbox: an event that was published just before the process
 * stopped is published again. A receiver drops the repeat by the event's
 * `id`, as `./EventConsumer` does.
 *
 * **What is sent.** The payload is decoded and encoded again by the event's
 * definition, so a receiver sees only the version that the route's
 * definitions have, and only fields that they know. A field that is annotated
 * as personal data (`./PersonalData`) is taken out, unless the route reveals
 * its class: absent where the schema allows it, and `null` otherwise.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Struct from "effect/Struct";
import * as BizError from "./BizError.js";
import * as CloudEvent from "./CloudEvent.js";
import * as DomainEvent from "./DomainEvent.js";
import type * as EventPublisher from "./EventPublisher.js";
import * as Outbox from "./Outbox.js";
import * as PersonalData from "./PersonalData.js";
import * as Subscriber from "./Subscriber.js";
import * as Tenancy from "./Tenancy.js";

/** Where a route's events go, and which they are. */
export interface Options {
  /** What carries them. */
  readonly publisher: EventPublisher.EventPublisher["Service"];
  /** The definitions of the events that may be forwarded. */
  readonly events: ReadonlyArray<DomainEvent.Any>;
  /**
   * Which of `events` are, by type ({@link matches}): all of them by default.
   * A pattern that matches none of them is a defect.
   */
  readonly types?: ReadonlyArray<string>;
  /**
   * Which of those the event's tenant wants: all of them by default. It is
   * run under the tenant for each batch. An event that the tenant does not
   * want when it is delivered is never forwarded.
   */
  readonly tenantTypes?: Effect.Effect<
    ReadonlyArray<string>,
    BizError.BizError,
    Tenancy.TenantContext
  >;
  /** The classes of personal data to leave in the payload. None by default. */
  readonly reveal?: ReadonlyArray<PersonalData.DataClass>;
  /**
   * How long a batch may take to publish before it has failed: less than the
   * dispatcher's `leaseFor`, or another dispatcher publishes it too. Default
   * 10 seconds.
   */
  readonly timeout?: Duration.Input;
}

/** Whether `rest` holds the pieces in order, the first of each found being the best choice. */
const holds = (rest: string, pieces: ReadonlyArray<string>): boolean =>
  Option.isSome(
    Array.reduce(pieces, Option.some(rest), (left: Option.Option<string>, piece) =>
      Option.flatMap(left, (text) => {
        const at = text.indexOf(piece);
        return at < 0 ? Option.none() : Option.some(text.slice(at + piece.length));
      }),
    ),
  );

/**
 * Whether an event type matches a pattern, in which `*` stands for any text,
 * dots included: `sales.*` is every event of sales, and `*.cancelled` every
 * cancellation.
 *
 * @example
 * ```ts
 * import * as Forwarding from "@thomasfosterau/effect-biz/Forwarding";
 *
 * console.log(Forwarding.matches("sales.*", "sales.order.confirmed")); // true
 * console.log(Forwarding.matches("sales.order", "sales.order.confirmed")); // false
 * ```
 */
export const matches = (pattern: string, type: string): boolean => {
  const [first = "", ...others] = pattern.split("*");
  return Option.match(Array.last(others), {
    onNone: () => pattern === type,
    onSome: (last) =>
      type.length >= first.length + last.length &&
      type.startsWith(first) &&
      type.endsWith(last) &&
      holds(type.slice(first.length, type.length - last.length), others.slice(0, -1)),
  });
};

const matchesAny = (patterns: ReadonlyArray<string>, type: string): boolean =>
  Array.some(patterns, (pattern) => matches(pattern, type));

/** One event type of a route: how an envelope of it becomes what is sent. */
type Prepare = (
  envelope: DomainEvent.Envelope,
) => Effect.Effect<CloudEvent.CloudEvent, BizError.ValidationError>;

const prepareWith = (
  definition: DomainEvent.Any,
  reveal: ReadonlyArray<PersonalData.DataClass>,
): Prepare => {
  const redact = PersonalData.redactor(definition.payload, reveal);
  return (envelope) =>
    Effect.gen(function* () {
      const event = yield* definition.decode(envelope);
      const { aggregate, payload } = event;
      const encoded = yield* definition.of({ aggregate, payload }).encoded;

      return CloudEvent.fromEnvelope(
        new DomainEvent.Envelope({
          ...Struct.omit(event, ["payload", "version"]),
          version: definition.version,
          payload: redact(encoded),
        }),
      );
    });
};

/** The definitions that the patterns choose; a pattern that chooses none is a defect. */
const chosen = (
  name: string,
  events: ReadonlyArray<DomainEvent.Any>,
  patterns: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<DomainEvent.Any>> => {
  const unused = Array.filter(
    patterns,
    (pattern) => !Array.some(events, ({ type }) => matches(pattern, type)),
  );
  return Array.isReadonlyArrayEmpty(unused)
    ? Effect.succeed(Array.filter(events, ({ type }) => matchesAny(patterns, type)))
    : Effect.die(
        BizError.invalid(["types"], `${name} forwards no event that matches ${unused.join(", ")}`),
      );
};

const sent: Subscriber.Answer = Result.succeed(undefined);

/** A failure as the answer to an event: final when the receiver rejected it. */
const refused = <E>(cause: Cause.Cause<E>): Subscriber.Answer =>
  Result.fail({
    error: Subscriber.deliveryError(cause),
    isFinal: Option.exists(Cause.findErrorOption(cause), Predicate.isTagged("EventRejected")),
  });

/** What a publisher that gave no result for an event is taken to have said. */
const unanswered: Subscriber.Answer = Result.fail({
  error: new Outbox.DeliveryError({ tag: "Unanswered", message: "The publisher gave no result" }),
  isFinal: false,
});

/** An effect that never fails, but for an interruption: its failure, as an answer. */
const settled = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<Result.Result<A, Subscriber.Answer>, never, R> =>
  effect.pipe(
    Effect.map((value) => Result.succeed(value)),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.succeed(Result.fail(refused(cause))),
    ),
  );

/** An event of a batch: ready to publish, or answered already (unwanted, or unreadable). */
type Prepared = Result.Result<CloudEvent.CloudEvent, Subscriber.Answer>;

/** Every event's answer, in order: the publisher's for those that were ready. */
const answerAll = (
  prepared: ReadonlyArray<Prepared>,
  published: ReadonlyArray<Subscriber.Answer>,
): ReadonlyArray<Subscriber.Answer> =>
  Array.mapAccum(prepared, 0, (next, each): readonly [number, Subscriber.Answer] =>
    Result.match(each, {
      onFailure: (answer) => [next, answer],
      onSuccess: () => [next + 1, Option.getOrElse(Array.get(published, next), () => unanswered)],
    }),
  )[1];

/**
 * A route: a subscriber that forwards the events chosen by `options` to its
 * publisher. `name` identifies it in the outbox, so keep it unique and
 * stable: a route under a new name is sent every event that the outbox still
 * holds.
 *
 * @example
 * ```ts
 * import { Array, Effect, Layer, Ref, Result, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import type * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Forwarding from "@thomasfosterau/effect-biz/Forwarding";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const Payload = Schema.Struct({ orderId: Schema.String });
 * const Confirmed = DomainEvent.make("sales.order.confirmed", Payload);
 * const Cancelled = DomainEvent.make("sales.order.cancelled", Payload);
 *
 * const program = Effect.gen(function* () {
 *   const queue = yield* Ref.make<ReadonlyArray<CloudEvent.CloudEvent>>([]);
 *   // An adapter's publisher; this one keeps the events.
 *   const publisher = {
 *     publish: (events: ReadonlyArray<CloudEvent.CloudEvent>) =>
 *       Effect.as(
 *         Ref.update(queue, Array.appendAll(events)),
 *         Array.map(events, () => Result.succeed(undefined)),
 *       ),
 *   };
 *   const toWarehouse = yield* Forwarding.make("forward.warehouse", {
 *     publisher,
 *     events: [Confirmed, Cancelled],
 *     types: ["*.confirmed"],
 *   });
 *   const dispatcher = yield* Dispatcher.make([toWarehouse]);
 *
 *   const aggregate = { kind: "SalesOrder", id: "o-1", version: 1 };
 *   yield* UnitOfWork.transaction(
 *     Effect.andThen(
 *       EventRecorder.record(Confirmed.of({ aggregate, payload: { orderId: "o-1" } })),
 *       EventRecorder.record(Cancelled.of({ aggregate, payload: { orderId: "o-1" } })),
 *     ),
 *   );
 *   yield* dispatcher.drain;
 *   return Array.map(yield* Ref.get(queue), ({ type, subject }) => [type, subject]);
 * });
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layerSequential, UnitOfWork.layerMemory)),
 * );
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * console.log(
 *   Effect.runSync(
 *     program.pipe(
 *       Effect.provide(layer),
 *       Tenancy.withTenant(tenant),
 *       Actor.withActor(Actor.system("example")),
 *     ),
 *   ),
 * ); // [["sales.order.confirmed.v1", "SalesOrder/o-1"]]
 * ```
 */
export const make = (name: string, options: Options): Effect.Effect<Subscriber.Subscriber> =>
  Effect.map(chosen(name, options.events, options.types ?? ["*"]), (definitions) => {
    const reveal = options.reveal ?? [];
    const timeout = options.timeout ?? "10 seconds";
    const prepares = HashMap.fromIterable(
      Array.map(
        definitions,
        (definition) => [definition.type, prepareWith(definition, reveal)] as const,
      ),
    );

    /** Which events each tenant of a batch wants, or why that could not be read. */
    const wantedBy = (envelopes: ReadonlyArray<DomainEvent.Envelope>) =>
      Effect.map(
        Effect.forEach(
          Array.dedupe(Array.map(envelopes, ({ tenantId }) => tenantId)),
          (tenantId) =>
            Effect.map(
              settled(Tenancy.withTenant(options.tenantTypes ?? Effect.succeed(["*"]), tenantId)),
              (patterns) => [tenantId, patterns] as const,
            ),
          { concurrency: 1 },
        ),
        HashMap.fromIterable,
      );

    const publish = (
      events: ReadonlyArray<CloudEvent.CloudEvent>,
    ): Effect.Effect<ReadonlyArray<Subscriber.Answer>> =>
      Array.isReadonlyArrayNonEmpty(events)
        ? options.publisher.publish(events).pipe(
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () => Effect.fail(new BizError.Unavailable({ service: name })),
            }),
            settled,
            Effect.map(
              Result.match({
                onFailure: (answer) => Array.map(events, () => answer),
                onSuccess: Array.map(
                  Result.match({
                    onFailure: (error) => refused(Cause.fail(error)),
                    onSuccess: () => sent,
                  }),
                ),
              }),
            ),
            Effect.withSpan("Forwarding.publish", {
              attributes: { route: name, events: events.length },
            }),
          )
        : Effect.succeed([]);

    const handleAll = (envelopes: ReadonlyArray<DomainEvent.Envelope>) =>
      Effect.gen(function* () {
        const wanted = yield* wantedBy(envelopes);
        const prepared = yield* Effect.forEach(
          envelopes,
          (envelope): Effect.Effect<Prepared> =>
            Option.match(
              Option.all([
                HashMap.get(wanted, envelope.tenantId),
                HashMap.get(prepares, envelope.type),
              ]),
              {
                // Never: every tenant was asked, and a claim is of one of the types.
                onNone: () => Effect.succeed(Result.fail(unanswered)),
                onSome: ([patterns, prepare]) =>
                  Result.match(patterns, {
                    onFailure: (answer) => Effect.succeed(Result.fail(answer)),
                    onSuccess: (types) =>
                      matchesAny(types, envelope.type)
                        ? settled(prepare(envelope))
                        : Effect.succeed(Result.fail(sent)),
                  }),
              },
            ),
          { concurrency: 1 },
        );

        return answerAll(prepared, yield* publish(Array.getSuccesses(prepared)));
      });

    return {
      name,
      types: Array.map(definitions, ({ type }) => type),
      handle: (envelope) =>
        Effect.flatMap(handleAll([envelope]), ([answer = unanswered]) =>
          Effect.mapError(Effect.fromResult(answer), ({ error }) => error),
        ),
      handleAll,
    };
  });
