/**
 * What the HTTP and RPC surfaces of leave share: the requests of the lists,
 * and each call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Employee from "../Employee.js";
import * as LeaveEntry from "../LeaveEntry.js";
import * as LeaveLedger from "../LeaveLedger.js";
import * as LeaveType from "../LeaveType.js";
import * as LeaveTypes from "../LeaveTypes.js";

const type = LeaveType.LeaveType.fields;

/** What a list of leave types may be filtered and sorted by. */
export const ListLeaveTypes = Api.listRequest({
  filter: { companyId: type.companyId, code: type.code, name: type.name },
  range: {},
  sort: ["code", "name"],
});

const entry = LeaveEntry.LeaveEntry.fields;

/** What a list of entries may be filtered and sorted by. */
export const ListEntries = Api.listRequest({
  filter: {
    companyId: entry.companyId,
    employeeId: entry.employeeId,
    leaveTypeId: entry.leaveTypeId,
    kind: entry.kind,
  },
  range: { on: entry.on },
  sort: ["on"],
});

/** A list of entries, with every condition a caller can write down. */
export const SearchEntries = Schema.Struct({
  ...ListEntries.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ employeeIds: Schema.optionalKey(Schema.Array(Employee.EmployeeId)) }),
  ),
});

/** A list of entries, with every condition a caller can write down. */
export type SearchEntries = typeof SearchEntries.Type;

/** The day to answer for, today unless given. */
export const AsOf = Schema.Struct({ asOf: Schema.optionalKey(CalendarDate.CalendarDate) });

/** The day to answer for. */
export type AsOf = typeof AsOf.Type;

/** Runs a call of the leave type service as the caller. */
export const withTypes = <A, E extends BizError.BizError, R>(
  call: (types: LeaveTypes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(LeaveTypes.LeaveTypes.use(call));

/** Runs a call of the leave ledger as the caller. */
export const withLedger = <A, E extends BizError.BizError, R>(
  call: (ledger: LeaveLedger.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(LeaveLedger.LeaveLedger.use(call));

/** Runs a list of leave types. */
export const findTypes = ({ query, page }: typeof ListLeaveTypes.Type) =>
  withTypes((types) => types.find(query, page));

/** Runs a list of entries. */
export const findEntries = ({ query, page, holding }: SearchEntries) =>
  withLedger((ledger) => ledger.find({ ...query, ...holding }, page));

/** Runs what the leave is worth. */
export const liabilityOn = ({ asOf }: AsOf) => withLedger((ledger) => ledger.liability(asOf));
