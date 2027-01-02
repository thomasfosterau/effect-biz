/** What a process's record becomes as things happen to it, whatever keeps the record. */

import * as Audit from "../../Audit.js";
import * as Entity from "../../Entity.js";
import type * as Repository from "../../Repository.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Process from "../Process.js";
import type * as ProcessLog from "../ProcessLog.js";

/** A process as an effect-domain type and aggregate. */
export const entity = Entity.make(Process.ENTITY, Process.Process);

type State = Pick<Process.Process, "status" | "waitingFor" | "endedAt">;

const isUndoFailed = ({ action }: Process.Entry) => action === "undo-failed";

/** A process that is not over. */
const going = (waitingFor: Process.Process["waitingFor"]): State => ({
  status: Array.isReadonlyArrayNonEmpty(waitingFor) ? "waiting" : "running",
  waitingFor,
  endedAt: Option.none(),
});

/** Where a process is once something has happened to it. */
const stateAfter = (
  process: Process.Process,
  { action, at, name }: Process.Entry,
  until: Option.Option<DateTime.Utc>,
): State => {
  const over = (status: Process.Status): State => ({
    status,
    waitingFor: [],
    endedAt: Option.some(at),
  });
  const others = Array.filter(process.waitingFor, (each) => !Option.contains(name, each.name));
  return Match.value(action).pipe(
    Match.when("completed", () => over("completed")),
    Match.when("ended", () =>
      over(Array.some(process.history, isUndoFailed) ? "failed" : "compensated"),
    ),
    Match.when("waiting", () =>
      going([
        ...others,
        ...Array.getSomes([
          Option.zipWith(name, until, (each, end) => ({ name: each, until: end })),
        ]),
      ]),
    ),
    Match.whenOr("arrived", "timed-out", () => going(others)),
    // A process that gives up no longer waits, and a parallel wait may have been cut off.
    Match.whenOr("step-undone", "undo-failed", () => going([])),
    Match.orElse(() => going(process.waitingFor)),
  );
};

const entryOf = (
  { action, name, eventId, failure }: ProcessLog.Happening,
  at: DateTime.Utc,
): Process.Entry => ({
  action,
  at,
  name: Option.fromUndefinedOr(name),
  eventId: Option.fromUndefinedOr(eventId),
  failure: Option.fromUndefinedOr(failure),
});

/** What a provider keeps the log in: its repository of processes. */
type Repositories = Pick<
  Repository.Port<Process.Process, Process.ProcessId>,
  "get" | "insert" | "update"
>;

/** The log over a repository of processes. */
export const recording = (repository: Repositories): ProcessLog.ProcessLog["Service"] => ({
  begin: Effect.fnUntraced(function* ({ id, name, documentId, companyId, startedBy }) {
    const audit = yield* Audit.created;
    const at = audit.createdAt;
    yield* repository
      .insert(
        new Process.Process({
          id,
          name,
          documentId,
          companyId,
          status: "running",
          waitingFor: [],
          startedAt: at,
          endedAt: Option.none(),
          history: [entryOf({ action: "started", eventId: startedBy }, at)],
          audit,
        }),
      )
      .pipe(Effect.catchTag("AlreadyExists", Effect.die));
  }),
  add: Effect.fnUntraced(
    function* (id, happening) {
      const process = yield* repository.get(id);
      const at = yield* DateTime.now;
      const entry = entryOf(happening, at);
      const until = Option.map(Option.fromUndefinedOr(happening.within), (within) =>
        DateTime.addDuration(at, within),
      );
      yield* repository.update(
        new Process.Process({
          ...Struct.omit(process, ["status", "waitingFor", "endedAt", "history"]),
          ...stateAfter(process, entry, until),
          history: Array.append(process.history, entry),
        }),
      );
    },
    Effect.catchTags({ NotFound: Effect.die, InvalidTransition: Effect.die }),
  ),
});
