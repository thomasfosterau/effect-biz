import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { type Vitest } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { expect, type TestContext } from "vite-plus/test";
import type * as Engine from "../../src/workflow/Engine.ts";
import * as Sample from "./sample.ts";

/** What outlives the engine's process: the stores, and the log of what the steps did. */
export type Stores =
  | Outbox.Outbox
  | Subscriber.Inbox
  | UnitOfWork.UnitOfWork
  | EventRecorder.EventRecorder
  | Sample.Log;

/** An engine under test. */
export interface Suite<R> {
  readonly engine: Layer.Layer<WorkflowEngine.WorkflowEngine, Engine.UnsupportedDatabase, R>;
  /** Skips a case that the database is not there for. */
  readonly guard: (context: TestContext) => Effect.Effect<void, never, R>;
}

const { companyId, tenantId } = Sample;

const ended = (decision: string) => [decision, tenantId, companyId, "user sam", "request-1"];

/** Runs `effect` in a process of its own, which stops when it ends. */
const inProcess = <A, E, R, RE>(
  suite: Suite<RE>,
  effect: Effect.Effect<A, E, R | Dispatcher.Dispatcher | WorkflowEngine.WorkflowEngine>,
) =>
  Effect.scoped(
    Effect.flatMap(Layer.build(Sample.host(suite.engine)), (context) =>
      Effect.provideContext(effect, context),
    ),
  );

/** What the steps logged, sorted: a relay may be ahead of the workflow. */
const lines = Effect.map(Effect.flatMap(Effect.service(Sample.Log), Ref.get), (logged) =>
  logged.toSorted(),
);

/** What every engine does. */
export const cases = <R>(it: Vitest.MethodsNonLive<R | Stores>, suite: Suite<R>) => {
  it.effect("runs a step, a timer and a signal to the end, for who started it", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* Sample.place("A");
          yield* Sample.place("A");
          yield* Sample.place("ignored");
          yield* Dispatcher.drain;
          yield* Sample.logged("awake A");
          yield* Sample.decide("A", "yes");
          yield* Sample.decide("A", "no, too late");
          yield* Sample.decide("ignored", "yes");
          yield* Dispatcher.drain;
          expect(yield* Sample.outcome("A")).toEqual(ended("yes"));
          yield* Dispatcher.drain;
        }),
      );
      expect(yield* lines).toEqual(["awake A", "reserve A", "reserved A"]);
    }),
  );

  it.effect("keeps a signal that comes before the workflow waits", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* Sample.decide("B", "early");
          yield* Dispatcher.drain;
          yield* Sample.place("B");
          yield* Dispatcher.drain;
          expect(yield* Sample.outcome("B")).toEqual(ended("early"));
        }),
      );
    }),
  );
};

/** What only a durable engine does. */
export const durableCases = <R>(it: Vitest.MethodsNonLive<R | Stores>, suite: Suite<R>) => {
  it.effect("goes on after a restart in the middle of a timer, and one while it waits", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* Sample.place("C");
          yield* Dispatcher.drain;
          yield* Sample.logged("reserve C");
        }),
      );
      // It stopped before the timer ended. The relay may already have delivered `reserved C`.
      expect(yield* lines).not.toContain("awake C");
      yield* inProcess(suite, Sample.logged("awake C"));
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* Sample.decide("C", "yes");
          yield* Dispatcher.drain;
          expect(yield* Sample.outcome("C")).toEqual(ended("yes"));
        }),
      );
      // Each step ran once, although the workflow's body ran in three processes.
      expect(yield* lines).toEqual(["awake C", "reserve C", "reserved C"]);
    }),
  );
};
