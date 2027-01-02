/**
 * What is known of a running process: what it did, what it waits for and how
 * it ended, for a host's dashboards.
 *
 * `./ProcessManager` writes a {@link Process} as it goes, and `./Processes`
 * reads it. It has ids, names and times, and no personal data.
 *
 * See {@link isOver} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";

/** The kind of entity a process is: what errors and policies name. */
export const ENTITY = "WorkflowProcess";

/** A process's id, which is also its workflow's execution id. */
export const ProcessId = Id.opaque("WorkflowProcessId");

/** A process's id. */
export type ProcessId = typeof ProcessId.Type;

/**
 * Where a process is: `running` its steps, `waiting` for an event, or over.
 * It ended well (`completed`); or it could not, and everything it had done was
 * undone (`compensated`), or something could not be (`failed`), which takes a
 * person.
 */
export const Status = Schema.Literals(["running", "waiting", "completed", "compensated", "failed"]);

/** Where a process is. */
export type Status = typeof Status.Type;

/** What a process waits for: one of the names its manager gives to what it awaits. */
export const Waiting = Schema.Struct({
  /** The name. */
  name: Schema.NonEmptyString,
  /** When it stops waiting. */
  until: Schema.DateTimeUtcFromString,
});

/** What a process waits for. */
export type Waiting = typeof Waiting.Type;

/** What can happen to a process, or to a step or a wait of it. */
export const Action = Schema.Literals([
  "started",
  "step-done",
  "step-failed",
  "waiting",
  "arrived",
  "timed-out",
  "step-undone",
  "undo-failed",
  "completed",
  "ended",
]);

/** What can happen to a process. */
export type Action = typeof Action.Type;

/** One thing that happened to a process. */
export const Entry = Schema.Struct({
  /** What happened. */
  action: Action,
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The step, or what it waited for. */
  name: Schema.OptionFromNullOr(Schema.NonEmptyString),
  /** The event that started it or that it waited for. */
  eventId: Schema.OptionFromNullOr(DomainEvent.EventId),
  /** What a step or the process failed with: the error's tag, `"Defect"` or `"Interrupted"`. */
  failure: Schema.OptionFromNullOr(Schema.NonEmptyString),
});

/** One thing that happened to a process. */
export type Entry = typeof Entry.Type;

/** One run of a process manager, which is about one document. */
export class Process extends Schema.Class<Process, { readonly brand: unique symbol }>(
  "@effect-biz/workflow/Process/Process",
)({
  /** Its id. */
  id: ProcessId,
  /** Its manager's name, such as `"sales.order-to-cash"`. */
  name: Schema.NonEmptyString,
  /** What its events are correlated by: the id of the document it is about. */
  documentId: Schema.NonEmptyString,
  /** The company it acts for, when the event that started it was recorded for one. */
  companyId: Schema.OptionFromNullOr(Tenancy.CompanyId),
  /** Where it is. */
  status: Status,
  /** What it waits for now. */
  waitingFor: Schema.Array(Waiting),
  /** When it started. */
  startedAt: Schema.DateTimeUtcFromString,
  /** When it was over; `None` until then. */
  endedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** All that happened, oldest first. */
  history: Schema.Array(Entry),
  /** Who started it, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * Whether a process is over, and how ever it ended.
 *
 * @example
 * ```ts
 * import * as Process from "@thomasfosterau/effect-biz/workflow/Process";
 *
 * console.log(Process.isOver({ status: "waiting" }), Process.isOver({ status: "compensated" })); // false true
 * ```
 */
export const isOver = ({ status }: Pick<Process, "status">): boolean =>
  status !== "running" && status !== "waiting";

/** A query over processes, by `name`, `documentId`, `status` and `startedAt`. */
export type ProcessQuery = Query.Query<Process>;
