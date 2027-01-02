/**
 * The leave ledger service, which a provider implements: works out the leave
 * that builds up, records what is taken, and says how much there is.
 *
 * See {@link LeaveLedger} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Employee from "./Employee.js";
import * as LeaveEntry from "./LeaveEntry.js";

/** The kind of entity that policies name: an employee's leave, by the employee's id. */
export const ENTITY = "LeaveAccount";

/** What a caller may do with employees' leave. */
export type Verb = "accrue" | "record" | "read" | "list" | "value";

/**
 * The actions this service authorises, on `LeaveAccount::"<employee id>"`, or
 * on `"*"` for everybody's, for the host's `AuthorizationModel`. So a policy
 * can let people read their own. `leave:value` shows what people are paid.
 */
export const actions: Authorization.Catalogue<"leave", Verb> = Authorization.catalogue({
  resource: "leave",
  entityType: ENTITY,
  verbs: ["accrue", "record", "read", "list", "value"],
});

/** What a command fails with. */
type Refused = CommandError | BizError.BusinessRuleViolation;

/** What a read fails with. */
type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.NotFound
  | BizError.ValidationError
  | BizError.BusinessRuleViolation;

/** The leave ledger's methods. */
export interface Service {
  /**
   * Works out the leave that built up over some days, by the rule of each
   * active leave type, and records it. It gives what it recorded.
   *
   * Call it again for the same days when something of them has changed: only
   * the difference is recorded, which is nothing when nothing did. Days that
   * share only some with an earlier call are refused
   * (`hr.leave-accrual-overlap`), and so are hours on a day that no contract
   * covers (`hr.leave-outside-contract`).
   *
   * Each employee is done on their own, so one that is refused leaves those
   * before them recorded. It takes `leave:accrue`.
   */
  readonly accrue: (
    input: LeaveEntry.AccrueInput,
  ) => Effect.Effect<
    ReadonlyArray<LeaveEntry.LeaveEntry>,
    Refused,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Records leave that was taken, paid out or lost, or puts a balance right.
   * A taking is of a day that the company employs them
   * (`hr.leave-outside-employment`). One, or a payout, that would leave less
   * than nothing on that day or a later one is refused, unless the leave type
   * allows it (`hr.leave-short`).
   */
  readonly record: (
    input: LeaveEntry.RecordInput,
  ) => Effect.Effect<LeaveEntry.LeaveEntry, Refused, CallContext>;
  /**
   * Takes back an entry by recording its opposite, on the same day. What a
   * rule made, what is a reversal itself and what was taken back already are
   * refused (`hr.leave-not-reversible`). It takes `leave:record`, of everybody.
   */
  readonly reverse: (
    id: LeaveEntry.LeaveEntryId,
    input?: LeaveEntry.ReverseInput,
  ) => Effect.Effect<LeaveEntry.LeaveEntry, Refused, CallContext>;
  /**
   * How much leave an employee has at the end of a day, today unless given:
   * of each active leave type, and of any other of which there is some, by
   * code.
   */
  readonly balances: (
    employeeId: Employee.EmployeeId,
    asOf?: CalendarDate.CalendarDate,
  ) => Effect.Effect<ReadonlyArray<LeaveEntry.Balance>, ReadError, CallContext>;
  /** How an employee's balance of one leave type came about, over some days. It takes `leave:read`. */
  readonly statement: (
    employeeId: Employee.EmployeeId,
    input: LeaveEntry.StatementInput,
  ) => Effect.Effect<LeaveEntry.Statement, ReadError, CallContext>;
  /** One page of the tenant's entries that match. */
  readonly find: (
    query: LeaveEntry.LeaveEntryQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<LeaveEntry.LeaveEntry>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * The leave that the current company would have to pay out at the end of a
   * day, today unless given, and what it is worth at each employee's rate
   * then, for a provision to be made. Who has left is valued at their last
   * day's rate. It takes `leave:value`.
   */
  readonly liability: (
    asOf?: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    ReadonlyArray<LeaveEntry.Liability>,
    ReadError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link LeaveLedger} service.
 *
 * @example
 * ```ts
 * import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
 *
 * console.log(LeaveLedger.actions.action("accrue")); // "leave:accrue"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class LeaveLedger extends Context.Service<LeaveLedger, Service>()(
  "@effect-biz/hr/LeaveLedger/LeaveLedger",
) {}

/** What a provider writes of {@link LeaveLedger}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      accrue: Effect.fn("LeaveLedger.accrue")(function* (raw) {
        const input = yield* validated(LeaveEntry.AccrueInput, raw);
        yield* authorize("accrue", "*");
        return yield* provider.accrue(input);
      }),
      record: Effect.fn("LeaveLedger.record")(function* (raw) {
        const input = yield* validated(LeaveEntry.RecordInput, raw);
        yield* authorize("record", input.employeeId);
        return yield* provider.record(input);
      }),
      reverse: Effect.fn("LeaveLedger.reverse")(function* (id, raw = {}) {
        const input = yield* validated(LeaveEntry.ReverseInput, raw);
        yield* authorize("record", "*");
        return yield* provider.reverse(id, input);
      }),
      balances: Effect.fn("LeaveLedger.balances")(function* (employeeId, asOf) {
        yield* authorize("read", employeeId);
        return yield* provider.balances(employeeId, asOf);
      }),
      statement: Effect.fn("LeaveLedger.statement")(function* (employeeId, raw) {
        const input = yield* validated(LeaveEntry.StatementInput, raw);
        yield* authorize("read", employeeId);
        return yield* provider.statement(employeeId, input);
      }),
      find: Effect.fn("LeaveLedger.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      liability: Effect.fn("LeaveLedger.liability")(function* (asOf) {
        yield* authorize("value", "*");
        return yield* provider.liability(asOf);
      }),
    };
  });
