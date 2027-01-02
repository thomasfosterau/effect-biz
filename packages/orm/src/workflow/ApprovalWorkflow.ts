/**
 * The workflow that waits beside each approval request, and escalates a step
 * that takes too long.
 *
 * The request itself holds every decision, and is right without this: a host
 * whose policies have no escalations need not run it. One that has gives
 * {@link layer} an engine (`./Engine`), and {@link subscribers} to core's
 * `Dispatcher.layer`.
 *
 * See {@link subscribers} for an example.
 *
 * @module
 */

import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as DurableClock from "effect/workflow/DurableClock";
import * as DurableDeferred from "effect/workflow/DurableDeferred";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import { Requests } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import { ApprovalStores, type WithoutApprovals } from "./internal/stores.js";
import * as Step from "@thomasfosterau/effect-biz/workflow/Step";
import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
import type * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import * as WorkflowSubscriber from "@thomasfosterau/effect-biz/workflow/WorkflowSubscriber";

/** The workflow of one request, from when it is made until it is decided or withdrawn. */
export const Approval = TenantWorkflow.make("approval.request", {
  payload: { requestId: ApprovalRequest.RequestId },
  idempotencyKey: ({ requestId }) => requestId,
});

/** What became of a step: the next one began, or the request is over. */
const Became = Schema.Literals(["next", "over"]);

/** What a step that may escalate waits for. */
const Waited = Schema.Literals(["next", "over", "late"]);

/** The news of a step, which the decisions' events give. */
const newsOf = (step: number) => DurableDeferred.make(`step/${step}`, { success: Became });

/** When each step of a request escalates, if it does: none of one that needs nobody. */
const Plan = Schema.Array(Schema.OptionFromNullOr(Schema.DurationFromMillis));

/** From 200 ms, to once a minute. */
const backoff = Schedule.min([
  Schedule.exponential("200 millis", 1.5),
  Schedule.spaced("1 minute"),
]);

const readPlan = (requestId: ApprovalRequest.RequestId) =>
  Activity.make({
    name: "plan",
    success: Plan,
    execute: Effect.gen(function* () {
      const requests = yield* ApprovalStores.from("requests");
      const { steps } = yield* requests.get(requestId);

      return Array.map(steps, ({ escalation }) => Option.map(escalation, ({ after }) => after));
    }).pipe(
      Effect.retry({ schedule: backoff, while: ({ _tag }) => _tag === "Unavailable" }),
      Effect.orDie,
    ),
  });

const escalate = (requestId: ApprovalRequest.RequestId, step: number) =>
  Step.once({
    name: `escalate/${step}`,
    execute: Effect.gen(function* () {
      const requests = yield* ApprovalStores.from("requests");
      const at = yield* DateTime.now;
      yield* requests.execute(Requests.aggregate, requestId, new Requests.Escalate({ at, step }));
    }).pipe(
      Effect.catchTags({
        AlreadyExists: Effect.die,
        BusinessRuleViolation: Effect.die,
        InvalidTransition: Effect.die,
        NotFound: Effect.die,
      }),
      Actor.withActor(Actor.system(Requests.system.id)),
    ),
  });

/** Waits for a step's news, and escalates it when that takes too long. */
const follow = Effect.fnUntraced(function* (
  requestId: ApprovalRequest.RequestId,
  step: number,
  escalatesAfter: (typeof Plan.Type)[number],
) {
  const news = DurableDeferred.await(newsOf(step));
  if (Option.isNone(escalatesAfter)) return yield* news;
  const waited = yield* DurableDeferred.raceAll({
    name: `step/${step}`,
    success: Waited,
    error: Schema.Never,
    effects: [
      news,
      Effect.as(
        DurableClock.sleep({
          name: `escalation/${step}`,
          duration: escalatesAfter.value,
          inMemoryThreshold: 0,
        }),
        "late" as const,
      ),
    ],
  });
  if (waited !== "late") return waited;
  yield* escalate(requestId, step);
  return yield* news;
});

/** What a request is before its first step. */
const begun: ReturnType<typeof follow> = Effect.succeed("next");

/** Runs {@link Approval} on the current engine. */
export const layer: Layer.Layer<
  never,
  never,
  | WorkflowEngine.WorkflowEngine
  | WithoutApprovals<never>
  | EventRecorder.EventRecorder
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
> = TenantWorkflow.toLayer(Approval, ({ requestId }) =>
  Effect.gen(function* () {
    const plan = yield* readPlan(requestId);
    yield* Array.reduce(plan, begun, (before, escalatesAfter, step) =>
      Effect.filterOrElse(
        before,
        (became) => became === "over",
        () => follow(requestId, step, escalatesAfter),
      ),
    );
  }),
).pipe(Layer.provide(ApprovalStores.layer));

const about = (
  scope: WorkflowScope.WorkflowScope,
  requestId: ApprovalRequest.RequestId,
  step: number,
  value: typeof Became.Type,
) => Option.some({ payload: { scope, requestId }, deferred: newsOf(step), value });

/**
 * The subscribers that start the workflow and tell it what was decided, for
 * the host's `Dispatcher.layer`, with its others.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { WorkflowEngine } from "effect/workflow";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ApprovalWorkflow from "@thomasfosterau/effect-biz-orm/workflow/ApprovalWorkflow";
 *
 * const layer = Layer.mergeAll(
 *   WorkflowEngine.layerMemory, // `Engine.layer()` instead
 *   Subscriber.layerInboxMemory,
 *   UnitOfWork.layerMemory,
 * );
 * const subscribers = Effect.runSync(ApprovalWorkflow.subscribers.pipe(Effect.provide(layer)));
 * console.log(subscribers.map(({ name }) => name)); // [ "approval.start", "approval.advance", "approval.end" ]
 * ```
 */
export const subscribers: Effect.Effect<
  ReadonlyArray<Subscriber.Subscriber>,
  never,
  Subscriber.Requirements<WorkflowEngine.WorkflowEngine>
> = Effect.all(
  [
    WorkflowSubscriber.start("approval.start", {
      workflow: Approval,
      events: [ApprovalEvent.Requested],
      payload: ({ payload: { requestId } }, scope) => Option.some({ scope, requestId }),
    }),
    WorkflowSubscriber.signal("approval.advance", {
      workflow: Approval,
      events: [ApprovalEvent.StepApproved],
      signal: ({ payload: { requestId, step } }, scope) => about(scope, requestId, step, "next"),
    }),
    WorkflowSubscriber.signal("approval.end", {
      workflow: Approval,
      events: [ApprovalEvent.Approved, ApprovalEvent.Rejected, ApprovalEvent.Withdrawn],
      signal: ({ payload: { requestId, step } }, scope) =>
        Option.flatMap(Option.isOption(step) ? step : Option.some(step), (at) =>
          about(scope, requestId, at, "over"),
        ),
    }),
  ],
  { concurrency: 1 },
);
