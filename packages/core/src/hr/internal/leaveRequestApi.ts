/**
 * What the HTTP and RPC surfaces of leave requests share: the request of the
 * list, and each call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Department from "../Department.js";
import * as Employee from "../Employee.js";
import * as LeaveRequest from "../LeaveRequest.js";
import * as LeaveRequests from "../LeaveRequests.js";

const { companyId, employeeId, leaveTypeId, status, from, to } = LeaveRequest.LeaveRequest.fields;

/** What a list of requests may be filtered and sorted by. */
export const ListRequests = Api.listRequest({
  filter: { companyId, employeeId, leaveTypeId, status },
  range: { from, to },
  sort: ["from"],
});

/** A list of requests, with every condition a caller can write down. */
export const SearchRequests = Schema.Struct({
  ...ListRequests.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      employeeIds: Schema.optionalKey(Schema.Array(Employee.EmployeeId)),
      departmentIds: Schema.optionalKey(Schema.Array(Department.DepartmentId)),
    }),
  ),
});

/** A list of requests, with every condition a caller can write down. */
export type SearchRequests = typeof SearchRequests.Type;

/** Runs a call of the leave request service as the caller. */
export const withRequests = <A, E extends BizError.BizError, R>(
  call: (requests: LeaveRequests.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(LeaveRequests.LeaveRequests.use(call));

/** Runs a list of requests. */
export const findRequests = ({ query, page, holding }: SearchRequests) =>
  withRequests((requests) => requests.find({ ...query, ...holding }, page));
