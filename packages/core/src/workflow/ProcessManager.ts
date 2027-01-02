/**
 * Process managers: business processes that span modules, take time, and undo
 * what they did when they can't go on.
 *
 * {@link make} declares one: the event that starts it, the events it awaits,
 * and how each names the document the process is about. {@link toLayer} gives
 * it a body, which does its steps and waits with a {@link Run}, and
 * {@link subscribers} brings it its events. It is a `./TenantWorkflow`, so the
 * rules for a workflow's body hold for its own.
 *
 * What each process does is written to `./ProcessLog`, and read with
 * `./Processes`.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import type * as Actor from "../Actor.js";
import * as DomainEvent from "../DomainEvent.js";
import * as EntityRef from "../EntityRef.js";
import * as Subscriber from "../Subscriber.js";
import type * as UnitOfWork from "../UnitOfWork.js";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as DurableClock from "effect/workflow/DurableClock";
import * as DurableDeferred from "effect/workflow/DurableDeferred";
import * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as Process from "./Process.js";
import * as ProcessLog from "./ProcessLog.js";
import * as Step from "./Step.js";
import * as TenantWorkflow from "./TenantWorkflow.js";
import * as WorkflowSubscriber from "./WorkflowSubscriber.js";

/** Raised when what a process waited for did not come in time. */
export class TimedOut extends Schema.TaggedError<TimedOut, { readonly brand: unique symbol }>()(
  "TimedOut",
  {
    /** What it waited for. */
    waitedFor: Schema.NonEmptyString,
  },
) {
  /** A message naming what it waited for. */
  override get message(): string {
    return `${this.waitedFor} did not come in time`;
  }
}

/** The events that start a process or that it awaits, and which document each is about. */
export interface Trigger<Events extends ReadonlyArray<DomainEvent.Any>> {
  /** The events. */
  readonly events: Events;
  /**
   * The id of the document the process is about, or `None` for an event that
   * is of no interest. Every trigger of a process manager names a document
   * by the same id.
   */
  // A method, so that a trigger of any events is a `Trigger` of some.
  documentOf(this: void, event: DomainEvent.EventOf<Events[number]>): Option.Option<string>;
}

/** Any trigger. */
export type AnyTrigger = Trigger<ReadonlyArray<DomainEvent.Any>>;

/**
 * A {@link Trigger}.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as ProcessManager from "@thomasfosterau/effect-biz/workflow/ProcessManager";
 *
 * const Shipped = DomainEvent.make(
 *   "example.shipment.sent",
 *   Schema.Struct({ orderId: Schema.String, isLast: Schema.Boolean }),
 * );
 *
 * // An order has shipped when the last of its shipments has.
 * const shipped = ProcessManager.on([Shipped], ({ payload: { orderId, isLast } }) =>
 *   isLast ? Option.some(orderId) : Option.none(),
 * );
 * console.log(shipped.events.length); // 1
 * ```
 */
export const on = <const Events extends ReadonlyArray<DomainEvent.Any>>(
  events: Events,
  documentOf: (event: DomainEvent.EventOf<Events[number]>) => Option.Option<string>,
): Trigger<Events> => ({ events, documentOf });

const Arrived = Schema.Struct({
  /** The event's type. */
  type: Schema.NonEmptyString,
  /** The event's id. */
  eventId: DomainEvent.EventId,
  /** The record it happened to. */
  record: EntityRef.EntityRef,
});

/**
 * An event that a process waited for. The engine keeps it, so it has no
 * payload: read the record it is about in a step.
 */
export interface Arrival<Type extends string = string> extends Omit<typeof Arrived.Type, "type"> {
  /** The event's type, which tells apart those of one trigger. */
  readonly type: Type;
}

/** What a process awaits, by the names it knows them by. */
export type Awaits = Readonly<Record<string, AnyTrigger>>;

/** The types of a trigger's events. */
type TypesOf<T> = T extends Trigger<infer Events> ? Events[number]["type"] : never;

/** A process manager's workflow: its payload is the document, and it ends with nothing. */
export type WorkflowOf<Name extends string, Error extends Schema.Top> = Workflow.Workflow<
  Name,
  TenantWorkflow.PayloadOf<{ readonly documentId: typeof Schema.NonEmptyString }>,
  typeof Schema.Void,
  Schema.Union<readonly [typeof TimedOut, Error]>
>;

/** A process manager, as {@link make} declares it. */
export interface ProcessManager<
  Name extends string,
  Waits extends Awaits,
  Error extends Schema.Top,
> {
  /** Its name. */
  readonly name: Name;
  /** What starts a process. */
  readonly start: AnyTrigger;
  /** What a process awaits. */
  readonly awaits: Waits;
  /** Its workflow, for `poll`, `interrupt` and `resume`. */
  readonly workflow: WorkflowOf<Name, Error>;
}

/** What {@link make} takes. */
export interface Options<Waits extends Awaits, Error extends Schema.Top> {
  /** What starts a process. A document has one, however many events would start it. */
  readonly start: AnyTrigger;
  /** What a process awaits, `{}` when it is nothing. The names are stored. */
  readonly awaits: Waits;
  /** What a process can fail with besides {@link TimedOut}, `Schema.Never` when it is nothing. */
  readonly error: Error;
}

/**
 * Declares a process manager. Its name is stored: keep it while a process is
 * unfinished.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Schema } from "effect";
 * import { WorkflowEngine } from "effect/workflow";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ProcessLog from "@thomasfosterau/effect-biz/workflow/ProcessLog";
 * import * as ProcessManager from "@thomasfosterau/effect-biz/workflow/ProcessManager";
 * import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
 *
 * const Confirmed = DomainEvent.make("example.order.confirmed", Schema.Struct({}));
 * const Paid = DomainEvent.make("example.order.paid", Schema.Struct({}));
 *
 * const Prepayment = ProcessManager.make("example.prepayment", {
 *   start: ProcessManager.on([Confirmed], ({ aggregate }) => Option.some(aggregate.id)),
 *   awaits: { payment: ProcessManager.on([Paid], ({ aggregate }) => Option.some(aggregate.id)) },
 *   error: Schema.Never,
 * });
 *
 * const prepayments = ProcessManager.toLayer(Prepayment, ({ documentId, step, waitFor }) =>
 *   Effect.gen(function* () {
 *     yield* step("hold", {
 *       execute: Effect.sync(() => console.log(`hold ${documentId}`)),
 *       undo: Effect.sync(() => console.log(`let go of ${documentId}`)),
 *     });
 *     yield* waitFor("payment", "20 millis"); // days, in life
 *     yield* step("release", { execute: Effect.sync(() => console.log(`release ${documentId}`)) });
 *   }),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const event = yield* EventRecorder.record(
 *     Confirmed.of({ aggregate: { kind: "Order", id: "SO-1", version: 1 }, payload: {} }),
 *   );
 *   yield* Dispatcher.drain; // the relay of `Dispatcher.layer` does this in a host
 *   // Nobody pays. Executing it again joins the one that is running.
 *   const scope = WorkflowScope.fromEvent(event);
 *   const { message } = yield* Effect.flip(Prepayment.workflow.execute({ scope, documentId: "SO-1" }));
 *   console.log(message);
 * });
 *
 * const layer = Layer.merge(
 *   prepayments,
 *   Dispatcher.layerOnDemand(ProcessManager.subscribers(Prepayment)),
 * ).pipe(
 *   Layer.provideMerge(Layer.merge(EventRecorder.layer, ProcessLog.layerMemory)),
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       WorkflowEngine.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layer,
 *       Authorization.layerPermissive,
 *     ),
 *   ),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * );
 * // "hold SO-1", "let go of SO-1", "payment did not come in time"
 * ```
 */
export const make = <
  const Name extends string,
  const Waits extends Awaits,
  Error extends Schema.Top,
>(
  name: Name,
  { start, awaits, error }: Options<Waits, Error>,
): ProcessManager<Name, Waits, Error> => ({
  name,
  start,
  awaits,
  workflow: TenantWorkflow.make(name, {
    payload: { documentId: Schema.NonEmptyString },
    idempotencyKey: ({ documentId }) => documentId,
    success: Schema.Void,
    error: Schema.Union([TimedOut, error]),
  }),
});

/** What the parts of a process need beside their own services. */
export type Requirements =
  | Step.Requirements
  | ProcessLog.ProcessLog
  | Actor.CurrentActor
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance;

/** What a {@link Run}'s `step` takes. */
export interface StepOptions<Error extends Schema.Constraint, R, R2> {
  /** What it does, in one unit of work, whose writes commit once (`./Step`). */
  readonly execute: Effect.Effect<void, Error["Type"] | UnitOfWork.CommitFailure, R>;
  /** What undoes it, when the process can't go on: once too, and in a unit of work of its own. */
  readonly undo?: Effect.Effect<void, UnitOfWork.CommitFailure, R2>;
  /** What it can fail with. */
  readonly error?: Error;
}

/** A process as its body sees it. */
export interface Run<Waits extends Awaits> {
  /** The process's id. */
  readonly processId: Process.ProcessId;
  /** The document it is about. */
  readonly documentId: string;
  /**
   * Does a step once. When the process fails later, `undo` runs, after those
   * of the steps that were done after it. A step that failed is not undone,
   * as it committed nothing. `name` is unique among the steps, and stored.
   */
  readonly step: <R = never, R2 = never, Error extends Schema.Constraint = typeof Schema.Never>(
    name: string,
    options: StepOptions<Error, R, R2>,
  ) => Effect.Effect<
    void,
    Error["Type"],
    | Requirements
    | Scope.Scope
    | Error["DecodingServices"]
    | Exclude<R | R2, UnitOfWork.InTransaction>
  >;
  /**
   * Waits for one of the events of a trigger, and fails with {@link TimedOut}
   * when none has come `within` the time given. The first event counts, also
   * one that came before the process waited. A process that caught `TimedOut`
   * may wait for the same again.
   */
  readonly waitFor: <Name extends keyof Waits & string>(
    name: Name,
    within: Duration.Input,
  ) => Effect.Effect<Arrival<TypesOf<Waits[Name]>>, TimedOut, Requirements>;
}

/** What the history calls a failure. It never repeats a message, which may hold personal data. */
const failureOf = (cause: Cause.Cause<unknown>): string =>
  Cause.hasInterruptsOnly(cause) ? "Interrupted" : Subscriber.deliveryError(cause).tag;

const add = (id: Process.ProcessId, happening: ProcessLog.Happening) =>
  ProcessLog.ProcessLog.use((log) => log.add(id, happening));

/** What one await of an event is completed with. */
const arrivalOf = (name: string) => DurableDeferred.make(`await/${name}`, { success: Arrived });

/** Whether an arrival is of an event of this trigger. */
const isFrom = <T extends AnyTrigger>(
  { events }: T,
  arrival: Arrival,
): arrival is Arrival<TypesOf<T>> => Array.some(events, ({ type }) => type === arrival.type);

const runOf = <Waits extends Awaits>(
  processId: Process.ProcessId,
  documentId: string,
  awaits: Waits,
  waits: Ref.Ref<HashMap.HashMap<string, number>>,
): Run<Waits> => {
  /** Writes to the history alone. Each kind of step has names of its own, so that none is taken. */
  const note = (name: string, happening: ProcessLog.Happening) =>
    Step.once({ name, execute: add(processId, happening) });

  const undoing = <R>(name: string, undo: Effect.Effect<void, UnitOfWork.CommitFailure, R>) =>
    Step.once({
      name: `undo/${name}`,
      execute: Effect.andThen(undo, add(processId, { action: "step-undone", name })),
    }).pipe(
      // The steps before it are undone all the same.
      Effect.catchDefect(() =>
        note(`undo-failed/${name}`, { action: "undo-failed", name, failure: "Defect" }),
      ),
    );

  return {
    processId,
    documentId,
    step: (name, { execute, undo, error }) => {
      const done = Step.once({
        name: `step/${name}`,
        ...(error !== undefined && { error }),
        execute: Effect.andThen(execute, add(processId, { action: "step-done", name })),
      }).pipe(
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : note(`step-failed/${name}`, {
                action: "step-failed",
                name,
                failure: failureOf(cause),
              }),
        ),
      );
      return undo === undefined ? done : Workflow.withCompensation(done, () => undoing(name, undo));
    },
    waitFor: Effect.fnUntraced(function* <Name extends keyof Waits & string>(
      name: Name,
      duration: Duration.Input,
    ) {
      const within = Duration.fromInputUnsafe(duration);
      const before = yield* Ref.getAndUpdate(waits, (counts) =>
        HashMap.set(counts, name, Option.getOrElse(HashMap.get(counts, name), () => 0) + 1),
      );
      const wait = `${name}/${Option.getOrElse(HashMap.get(before, name), () => 0) + 1}`;
      yield* note(`wait/${wait}`, { action: "waiting", name, within });
      const arrived = yield* DurableDeferred.raceAll({
        name: `wait/${wait}`,
        success: Schema.OptionFromNullOr(Arrived),
        error: Schema.Never,
        effects: [
          Effect.asSome(DurableDeferred.await(arrivalOf(name))),
          DurableClock.sleep({
            name: `wait/${wait}`,
            duration: within,
            inMemoryThreshold: 0,
          }).pipe(Effect.as(Option.none<typeof Arrived.Type>())),
        ],
      });
      if (Option.isNone(arrived)) {
        yield* note(`waited/${wait}`, { action: "timed-out", name });
        return yield* new TimedOut({ waitedFor: name });
      }
      const trigger: Waits[Name] = awaits[name];
      const arrival = arrived.value;
      const { type, eventId } = arrival;
      yield* note(`waited/${wait}`, { action: "arrived", name, eventId });
      if (!isFrom(trigger, arrival)) {
        // Its manager no longer awaits the event, which a body can't be given.
        return yield* Effect.die(`${name} does not await ${type}`);
      }

      return arrival;
    }),
  };
};

/**
 * The layer that runs a process manager on the current engine. `body` runs on
 * behalf of who caused the event that started the process, and follows the
 * rules of every workflow: whatever it reads or changes is in a step, or an
 * `Activity`.
 *
 * When `body` fails, or the process is interrupted, what undoes its steps
 * runs, last step first.
 */
export const toLayer = <Name extends string, Waits extends Awaits, Error extends Schema.Top, R>(
  manager: ProcessManager<Name, Waits, Error>,
  body: (run: Run<Waits>) => Effect.Effect<void, TimedOut | Error["Type"], R>,
) =>
  TenantWorkflow.toLayer(
    manager.workflow,
    Effect.fnUntraced(function* ({ documentId, scope }, executionId) {
      const id = Process.ProcessId.make(executionId);
      const { companyId, startedBy } = scope;
      yield* Step.once({
        name: "start",
        execute: ProcessLog.ProcessLog.use((log) =>
          log.begin({ id, name: manager.name, documentId, companyId, startedBy }),
        ),
      });
      // The finalizers run last first, so this is after all that the steps undo.
      yield* Workflow.addFinalizer((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Step.once({
              name: "end",
              execute: add(id, { action: "ended", failure: failureOf(exit.cause) }),
            }),
      );
      yield* body(
        runOf(id, documentId, manager.awaits, yield* Ref.make(HashMap.empty<string, number>())),
      );
      yield* Step.once({ name: "complete", execute: add(id, { action: "completed" }) });
    }),
  );

/**
 * The subscribers that start a process manager's processes and tell them what
 * they await, for the host's `Dispatcher.layer`, with its others.
 */
export const subscribers = <Name extends string, Waits extends Awaits, Error extends Schema.Top>({
  name,
  start,
  awaits,
  workflow,
}: ProcessManager<Name, Waits, Error>): Effect.Effect<
  ReadonlyArray<Subscriber.Subscriber>,
  never,
  Subscriber.Requirements<WorkflowEngine.WorkflowEngine | Error["DecodingServices"]>
> =>
  Effect.all(
    [
      WorkflowSubscriber.start(`${name}.start`, {
        workflow,
        events: start.events,
        payload: (event, scope) =>
          Option.map(start.documentOf(event), (documentId) => ({ scope, documentId })),
      }),
      ...Array.map(Record.toEntries<string, AnyTrigger>(awaits), ([awaited, trigger]) =>
        WorkflowSubscriber.signal(`${name}.await-${awaited}`, {
          workflow,
          events: trigger.events,
          signal: (event, scope) =>
            Option.map(trigger.documentOf(event), (documentId) => ({
              payload: { scope, documentId },
              deferred: arrivalOf(awaited),
              value: {
                type: event.type,
                eventId: event.eventId,
                record: { entityKind: event.aggregate.kind, entityId: event.aggregate.id },
              },
            })),
        }),
      ),
    ],
    { concurrency: 1 },
  );
