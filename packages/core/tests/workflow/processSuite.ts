import { type Vitest } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as Process from "@thomasfosterau/effect-biz/workflow/Process";
import type * as ProcessLog from "@thomasfosterau/effect-biz/workflow/ProcessLog";
import * as ProcessManager from "@thomasfosterau/effect-biz/workflow/ProcessManager";
import * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { expect } from "vite-plus/test";
import type * as Engine from "./engineSuite.ts";
import * as Orders from "./orderToCash.ts";
import { companyId, request, scope, until } from "./sample.ts";

type Stores = Engine.Stores | ProcessLog.ProcessLog | Processes.Processes;

const { workflow } = Orders.OrderToCash;

const patient: Orders.Terms = { shipment: "1 day", payment: "1 day" };

/** Runs `effect` in a process of its own, with an engine and a relay, which stops when it ends. */
const inProcess = <A, E, R, EE, RE>(
  { engine }: Engine.Suite<EE, RE>,
  effect: Effect.Effect<A, E, R | Dispatcher.Dispatcher | WorkflowEngine.WorkflowEngine>,
  terms = patient,
) => {
  const host = Layer.merge(
    Orders.layer(terms),
    Dispatcher.layerOnDemand(ProcessManager.subscribers(Orders.OrderToCash)),
  ).pipe(Layer.provideMerge(engine));
  return Effect.scoped(
    Effect.flatMap(Layer.build(host), (context) => Effect.provideContext(effect, context)),
  );
};

/** Records events, and has the relay bring them. */
const tell = <A, E, R>(record: Effect.Effect<A, E, R>) => Effect.andThen(record, Dispatcher.drain);

const idOf = (documentId: string) =>
  Effect.map(workflow.executionId({ scope, documentId }), (id) => Process.ProcessId.make(id));

const asSam = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  request(effect).pipe(Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "sam")));

const read = (documentId: string) =>
  Effect.flatMap(idOf(documentId), (id) => Processes.Processes.use((_) => _.get(id))).pipe(asSam);

/** The process, once it is so. */
const once = (documentId: string, isSo: (process: Process.Process) => boolean) =>
  until(Effect.map(read(documentId), Option.liftPredicate(isSo)));

const waitingFor = (name: string) => (process: Process.Process) =>
  Array.some(process.waitingFor, (each) => each.name === name);

const story = ({ history }: Process.Process) =>
  Array.map(history, ({ action, name, failure }) =>
    [action, ...Array.getSomes([name, failure])].join(" "),
  );

/** What a process did before something went wrong while it waited for the payment. */
const invoiced = [
  "started",
  "step-done reserve stock",
  "waiting shipment",
  "arrived shipment",
  "step-done request invoice",
  "waiting payment",
];

/** What every engine does. */
export const cases = <E, R>(it: Vitest.MethodsNonLive<R | Stores>, suite: Engine.Suite<E, R>) => {
  it.effect("takes an order from its confirmation to its payment", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* tell(Orders.confirm("A"));
          const started = yield* once("A", waitingFor("shipment"));
          expect([started.name, started.documentId, started.status]).toEqual([
            "test.order-to-cash",
            "A",
            "waiting",
          ]);
          expect(started.companyId).toEqual(Option.some(companyId));
          const [wait] = started.waitingFor;
          const now = yield* DateTime.now;
          expect(wait !== undefined && DateTime.isGreaterThan(wait.until, now)).toBe(true);

          // A second confirmation joins the process that is running.
          yield* tell(Orders.confirm("A"));
          const shipped = yield* Orders.ship("A");
          yield* Dispatcher.drain;
          yield* once("A", waitingFor("payment"));
          yield* tell(Orders.pay("A"));
          const ended = yield* once("A", Process.isOver);
          expect([ended.status, story(ended)]).toEqual([
            "completed",
            [...invoiced, "arrived payment", "completed"],
          ]);
          expect(Option.isSome(ended.endedAt)).toBe(true);
          expect(Array.getSomes(Array.map(ended.history, ({ eventId }) => eventId))).toContain(
            shipped.eventId,
          );
        }),
      );
      expect(yield* Orders.done).toEqual(["reserve A", "invoice A"]);
    }),
  );

  it.effect("keeps an event that comes before the process waits for it, or starts", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* tell(Orders.pay("B"));
          yield* tell(Orders.confirm("B"));
          yield* tell(Orders.ship("B"));
          expect((yield* once("B", Process.isOver)).status).toBe("completed");
        }),
      );
    }),
  );

  it.effect("undoes every step, last first, when the payment does not come", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* tell(Orders.confirm("C"));
          yield* tell(Orders.ship("C"));
          const ended = yield* once("C", Process.isOver);
          expect([ended.status, ended.waitingFor, story(ended)]).toEqual([
            "compensated",
            [],
            [
              ...invoiced,
              "timed-out payment",
              "step-undone request invoice",
              "step-undone reserve stock",
              "ended TimedOut",
            ],
          ]);
        }),
        { ...patient, payment: "200 millis" },
      );
      expect(yield* Orders.done).toEqual(["reserve C", "invoice C", "credit C", "release C"]);
    }),
  );

  it.effect(
    "undoes what was done when the order is cancelled, and nothing when nothing was",
    (context) =>
      Effect.gen(function* () {
        yield* suite.guard(context);
        yield* inProcess(
          suite,
          Effect.gen(function* () {
            yield* tell(Orders.confirm("D"));
            yield* tell(Orders.cancel("D"));
            yield* tell(Orders.confirm("no stock"));
            expect(story(yield* once("D", Process.isOver)).slice(-3)).toEqual([
              "arrived shipment",
              "step-undone reserve stock",
              "ended OrderCancelled",
            ]);
            const refused = yield* once("no stock", Process.isOver);
            expect([refused.status, story(refused)]).toEqual([
              "compensated",
              ["started", "step-failed reserve stock OutOfStock", "ended OutOfStock"],
            ]);
          }),
        );
        expect(yield* Orders.done).toEqual(["reserve D", "release D"]);
      }),
  );

  it.effect("says so when a step can't be undone, and undoes the others", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* tell(Orders.confirm("stuck"));
          yield* tell(Orders.ship("stuck"));
          const ended = yield* once("stuck", Process.isOver);
          expect([ended.status, story(ended).slice(-3)]).toEqual([
            "failed",
            ["step-undone request invoice", "undo-failed reserve stock Defect", "ended TimedOut"],
          ]);
        }),
        { ...patient, payment: "200 millis" },
      );
      const found = yield* Processes.Processes.use((_) =>
        _.find({ eq: { status: "failed", name: "test.order-to-cash" } }),
      ).pipe(asSam);
      expect(Array.map(found.items, ({ documentId }) => documentId)).toEqual(["stuck"]);
    }),
  );

  it.effect("undoes what was done when a person stops the process", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      yield* inProcess(
        suite,
        Effect.gen(function* () {
          yield* tell(Orders.confirm("E"));
          yield* once("E", waitingFor("shipment"));
          yield* workflow.interrupt(yield* idOf("E"));
          const ended = yield* once("E", Process.isOver);
          expect([ended.status, story(ended).slice(-2)]).toEqual([
            "compensated",
            ["step-undone reserve stock", "ended Interrupted"],
          ]);
        }),
      );
      expect(yield* Orders.done).toEqual(["reserve E", "release E"]);
    }),
  );
};

/** What only a durable engine does. */
export const durableCases = <E, R>(
  it: Vitest.MethodsNonLive<R | Stores>,
  suite: Engine.Suite<E, R>,
) => {
  it.effect("goes on after restarts, and does and undoes each step once", (context) =>
    Effect.gen(function* () {
      yield* suite.guard(context);
      const terms = { ...patient, payment: "500 millis" } as const;
      yield* inProcess(
        suite,
        Effect.andThen(tell(Orders.confirm("F")), once("F", waitingFor("shipment"))),
        terms,
      );
      yield* inProcess(
        suite,
        Effect.andThen(tell(Orders.ship("F")), once("F", waitingFor("payment"))),
        terms,
      );
      // The time to pay runs out while no process of the host is up.
      const ended = yield* inProcess(suite, once("F", Process.isOver), terms);
      expect([ended.status, story(ended)]).toEqual([
        "compensated",
        [
          ...invoiced,
          "timed-out payment",
          "step-undone request invoice",
          "step-undone reserve stock",
          "ended TimedOut",
        ],
      ]);
      expect(yield* Orders.done).toEqual(["reserve F", "invoice F", "credit F", "release F"]);
    }),
  );
};
