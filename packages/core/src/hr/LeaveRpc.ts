/**
 * Leave over `effect/rpc`: the same commands and queries as over HTTP. It is
 * a group of its own, for a host that keeps leave.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Employee from "./Employee.js";
import * as Internal from "./internal/leaveApi.js";
import * as LeaveEntry from "./LeaveEntry.js";
import * as LeaveType from "./LeaveType.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const type = { id: LeaveType.LeaveTypeId, success: LeaveType.LeaveType };

const entry = { id: LeaveEntry.LeaveEntryId, success: LeaveEntry.LeaveEntry };

/** Every command and query of `LeaveTypes` and `LeaveLedger`. */
export const LeaveRpcs = RpcGroup.make(
  Rpc.make("leave-type.create", {
    payload: LeaveType.CreateInput,
    success: type.success,
    error,
  }),
  Rpc.make("leave-type.get", { payload: { id: type.id }, success: type.success, error }),
  Rpc.make("leave-type.list", {
    payload: Internal.ListLeaveTypes,
    success: Api.page(type.success),
    error,
  }),
  Rpc.make("leave-type.update", {
    payload: { id: type.id, input: LeaveType.UpdateInput, version },
    success: type.success,
    error,
  }),
  Rpc.make("leave-type.archive", {
    payload: { id: type.id, version },
    success: type.success,
    error,
  }),
  Rpc.make("leave-type.restore", {
    payload: { id: type.id, version },
    success: type.success,
    error,
  }),
  Rpc.make("entry.accrue", {
    payload: LeaveEntry.AccrueInput,
    success: Schema.Array(entry.success),
    error,
  }),
  Rpc.make("entry.record", { payload: LeaveEntry.RecordInput, success: entry.success, error }),
  Rpc.make("entry.reverse", {
    payload: { id: entry.id, input: LeaveEntry.ReverseInput },
    success: entry.success,
    error,
  }),
  Rpc.make("entry.list", {
    payload: Internal.SearchEntries,
    success: Api.page(entry.success),
    error,
  }),
  Rpc.make("balance.list", {
    payload: { employeeId: Employee.EmployeeId, ...Internal.AsOf.fields },
    success: Schema.Array(LeaveEntry.Balance),
    error,
  }),
  Rpc.make("balance.statement", {
    payload: { employeeId: Employee.EmployeeId, ...LeaveEntry.StatementInput.fields },
    success: LeaveEntry.Statement,
    error,
  }),
  Rpc.make("balance.liability", {
    payload: Internal.AsOf,
    success: Schema.Array(LeaveEntry.Liability),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("leave.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link LeaveRpcs}, over `LeaveTypes` and `LeaveLedger`.
 *
 * @example
 * ```ts
 * import * as HrRpc from "@thomasfosterau/effect-biz/hr/Rpc";
 * import * as LeaveRpc from "@thomasfosterau/effect-biz/hr/LeaveRpc";
 *
 * // Serve it with HR's own, and give the server both groups' handlers.
 * const rpcs = HrRpc.HrRpcs.merge(LeaveRpc.LeaveRpcs);
 *
 * console.log(rpcs.requests.has("leave.entry.record")); // true
 * ```
 */
export const layer = LeaveRpcs.toLayer({
  "leave.leave-type.create": (input) => Internal.withTypes((types) => types.create(input)),
  "leave.leave-type.get": (payload) => Internal.withTypes((types) => types.get(payload.id)),
  "leave.leave-type.list": Internal.findTypes,
  "leave.leave-type.update": (payload) =>
    Internal.withTypes((types) => types.update(payload.id, payload.input, payload.version)),
  "leave.leave-type.archive": (payload) =>
    Internal.withTypes((types) => types.archive(payload.id, payload.version)),
  "leave.leave-type.restore": (payload) =>
    Internal.withTypes((types) => types.restore(payload.id, payload.version)),
  "leave.entry.accrue": (input) => Internal.withLedger((ledger) => ledger.accrue(input)),
  "leave.entry.record": (input) => Internal.withLedger((ledger) => ledger.record(input)),
  "leave.entry.reverse": (payload) =>
    Internal.withLedger((ledger) => ledger.reverse(payload.id, payload.input)),
  "leave.entry.list": Internal.findEntries,
  "leave.balance.list": (payload) =>
    Internal.withLedger((ledger) => ledger.balances(payload.employeeId, payload.asOf)),
  "leave.balance.statement": ({ employeeId, ...input }) =>
    Internal.withLedger((ledger) => ledger.statement(employeeId, input)),
  "leave.balance.liability": Internal.liabilityOn,
});
