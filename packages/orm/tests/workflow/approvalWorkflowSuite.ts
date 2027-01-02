import { type Vitest } from "@effect/vitest";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { expect, type TestContext } from "vite-plus/test";
import type * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import type * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as ApprovalWorkflow from "../../src/workflow/ApprovalWorkflow.ts";
import type * as Engine from "../../src/workflow/Engine.ts";
import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import {
  approve,
  as,
  aud,
  managerStep,
  policyOf,
  type servicesOver,
  step,
  story,
  submit,
  tenant,
  user,
} from "./approvalFixtures.ts";
import { scope } from "../../../core/tests/workflow/sample.ts";

const { Approvals: Service } = Approvals;

type Services = Layer.Success<ReturnType<typeof servicesOver<never, never, never>>>;

/** An engine under test. */
interface Suite<R> {
  readonly engine: Layer.Layer<WorkflowEngine.WorkflowEngine, Engine.UnsupportedDatabase, R>;
  /** Skips a case that the database is not there for. */
  readonly guard: (context: TestContext) => Effect.Effect<void, never, R>;
}

/** Runs `effect` in a process of its own, with an engine and a relay, which stops when it ends. */
const inProcess = <A, E, R, RE>(
  { engine }: Suite<RE>,
  effect: Effect.Effect<A, E, R | Dispatcher.Dispatcher | WorkflowEngine.WorkflowEngine>,
) => {
  const host = Layer.merge(
    ApprovalWorkflow.layer,
    Dispatcher.layerOnDemand(ApprovalWorkflow.subscribers),
  ).pipe(Layer.provideMerge(engine));
  return Effect.scoped(
    Effect.flatMap(Layer.build(host), (context) => Effect.provideContext(effect, context)),
  );
};

/** Asks again until `found` is there. */
const until = <A, E, R>(found: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.flatMap(found, Effect.fromOption).pipe(
    Effect.retry({ schedule: Schedule.spaced("25 millis"), times: 400 }),
  );

const read = (id: ApprovalRequest.RequestId) => Service.use((_) => _.get(id)).pipe(as("ana"));

/** Waits until a request says that a step of it escalated. */
const escalated = (id: ApprovalRequest.RequestId) =>
  until(
    Effect.map(
      read(id),
      Option.liftPredicate(({ history }) =>
        Array.some(history, ({ action }) => action === "escalated"),
      ),
    ),
  );

/** Waits until a request's workflow has ended. */
const ended = (requestId: ApprovalRequest.RequestId) =>
  Effect.flatMap(
    ApprovalWorkflow.Approval.executionId({
      // Only the tenant is part of an execution's id.
      scope: WorkflowScope.fromEvent({
        companyId: scope.companyId,
        actor: scope.actor,
        correlationId: scope.correlationId,
        tenantId: tenant,
        eventId: scope.startedBy,
      }),
      requestId,
    }),
    (executionId) =>
      until(
        Effect.map(
          ApprovalWorkflow.Approval.poll(executionId),
          Option.filter((result) => result instanceof Workflow.Complete),
        ),
      ),
  ).pipe(Effect.flatMap(({ exit }) => exit));

const late = (after: Duration.Input): ApprovalPolicy.Step => ({
  ...managerStep,
  escalation: { after: Duration.fromInputUnsafe(after), to: [user("max"), user("sam")] },
});

/** Nobody for what is small; else the manager, who has so long, and then two of the board. */
const threeRules = (after: Duration.Input) =>
  policyOf([
    {
      name: "small",
      when: { amount: { currency: aud("0").currency, below: aud("500").amount } },
      steps: [],
    },
    { name: "large", steps: [late(after), step("Board", "all", ["lee", "ana"])] },
  ]);

const whole = [
  "requested by sam",
  "escalated by approvals at 0 to max",
  "approved by max at 0",
  "approved by lee at 1",
  "approved by ana at 1",
];

/** What every engine does. */
export const cases = <R>(it: Vitest.MethodsNonLive<R | Services>, suite: Suite<R>) => {
  it.effect("escalates a step that takes too long, and ends when all is approved", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* threeRules("200 millis");
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          const small = yield* submit("sam", "A", { amount: aud("10") });
          const { id } = yield* submit("sam", "B", { amount: aud("900") });
          yield* Dispatcher.drain;
          yield* ended(small.id);
          yield* escalated(id);
          yield* approve("max", id);
          yield* approve("lee", id);
          const done = yield* approve("ana", id);
          expect([done.status, story(done)]).toEqual(["approved", whole]);
          yield* Dispatcher.drain;
          yield* ended(id);
        }),
      );
    }),
  );

  it.effect("does not escalate a step that was answered, or a request that is over", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* threeRules("400 millis");
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          const [first, second] = [yield* submit("sam", "A"), yield* submit("sam", "B")];
          yield* approve("kim", first.id);
          yield* Service.use((_) => _.withdraw(second.id)).pipe(as("sam"));
          yield* Dispatcher.drain;
          yield* ended(second.id);
          yield* Effect.sleep("700 millis");
          expect(story(yield* read(first.id))).toEqual([
            "requested by sam",
            "approved by kim at 0",
          ]);
          expect(story(yield* read(second.id))).toEqual([
            "requested by sam",
            "withdrawn by sam at 0",
          ]);
        }),
      );
    }),
  );
};

/** What only a durable engine does. */
export const durableCases = <R>(it: Vitest.MethodsNonLive<R | Services>, suite: Suite<R>) => {
  it.effect(
    "goes on after a restart while it waits to escalate, and one before the last step",
    (context) =>
      Effect.gen(function* () {
        yield* suite.guard(context);
        yield* threeRules("400 millis");
        const { id } = yield* submit("sam", "A", { amount: aud("900") });
        yield* inProcess(suite, Dispatcher.drain);
        expect(story(yield* read(id))).toEqual(["requested by sam"]);
        yield* inProcess(suite, escalated(id));
        yield* approve("max", id);
        yield* inProcess(suite, Dispatcher.drain);
        yield* approve("lee", id);
        yield* approve("ana", id);
        yield* inProcess(suite, Effect.andThen(Dispatcher.drain, ended(id)));
        const done = yield* read(id);
        expect([done.status, story(done)]).toEqual(["approved", whole]);
      }),
  );
};
