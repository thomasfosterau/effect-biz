import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { expect } from "vite-plus/test";
import * as Step from "../../src/workflow/Step.ts";
import * as WorkflowScope from "../../src/workflow/WorkflowScope.ts";
import * as Sample from "./sample.ts";

const memory = Layer.mergeAll(
  Sample.logLayer,
  Sample.recorder,
  Layer.sync(WorkflowEngine.WorkflowInstance, () =>
    WorkflowEngine.WorkflowInstance.initial(Sample.Order, "execution"),
  ),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Outbox.layerMemory,
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      WorkflowEngine.layerMemory,
    ),
  ),
);

/** Runs a step's own effect, as an engine does that has no result for it. */
const run = <E, R>(step: { readonly executeEncoded: Effect.Effect<unknown, E, R> }) =>
  step.executeEncoded.pipe(
    WorkflowScope.provide(Sample.scope),
    Effect.scoped,
    Effect.mapError(String),
  );

const conflict = new BizError.ConcurrencyConflict({
  entity: "Order",
  id: "A",
  expected: 1,
  actual: 2,
});

layer(memory, { buildPerTest: true })("Step.once", (it) => {
  it.effect("writes once, when its process stopped before its result was stored", () =>
    Effect.gen(function* () {
      yield* run(Sample.reserve("A"));
      yield* run(Sample.reserve("A"));
      expect(yield* Effect.flatMap(Effect.service(Sample.Log), Ref.get)).toEqual(["reserve A"]);
    }),
  );

  it.effect("keeps a failure as its result, and may write when it is run again", () =>
    Effect.gen(function* () {
      const refused = yield* Ref.make(true);
      const step = Step.once({
        name: "refuse",
        error: Schema.String,
        execute: Effect.flatMap(Ref.getAndSet(refused, false), (fails) =>
          fails ? Effect.fail("no") : Sample.log("written"),
        ),
      });
      expect(yield* Effect.exit(run(step))).toEqual(Exit.fail("no"));
      yield* run(step);
      expect(yield* Effect.flatMap(Effect.service(Sample.Log), Ref.get)).toEqual(["written"]);
    }),
  );

  it.effect("waits for a database that is away", () =>
    Effect.gen(function* () {
      const tries = yield* Ref.make(0);
      const step = Step.once({
        name: "wait",
        execute: Effect.flatMap(
          Ref.updateAndGet(tries, (count) => count + 1),
          (count) => (count < 30 ? new BizError.Unavailable({ service: "Database" }) : Effect.void),
        ),
      });
      const fiber = yield* Effect.forkChild(run(step));
      yield* TestClock.adjust("1 hour");
      yield* Fiber.join(fiber);
      expect(yield* Ref.get(tries)).toBe(30);
    }),
  );

  it.effect("ends in a defect when a write always conflicts", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        run(Step.once({ name: "stale", execute: Effect.fail(conflict) })),
      );
      yield* TestClock.adjust("1 hour");
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );
});

layer(Layer.empty)("WorkflowScope.provide", (it) => {
  it.effect("takes out a company that the scope has not", () =>
    Effect.gen(function* () {
      const company = Effect.serviceOption(Tenancy.CompanyContext);
      const none = new WorkflowScope.WorkflowScope({
        ...Struct.omit(Sample.scope, ["companyId"]),
        companyId: Option.none(),
      });
      expect(
        yield* company.pipe(WorkflowScope.provide(none), Tenancy.withCompany(Sample.companyId)),
      ).toEqual(Option.none());
      expect(yield* WorkflowScope.provide(company, Sample.scope)).toEqual(
        Option.some({ companyId: Sample.companyId }),
      );
    }),
  );
});
