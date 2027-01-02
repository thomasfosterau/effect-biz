/**
 * Leave requests over `effect/rpc`: the same commands and queries as over
 * HTTP, in a group of their own.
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
import * as Internal from "./internal/leaveRequestApi.js";
import * as LeaveRequest from "./LeaveRequest.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const id = LeaveRequest.LeaveRequestId;

const success = LeaveRequest.LeaveRequest;

/** Every command and query of `LeaveRequests`. */
export const LeaveRequestRpcs = RpcGroup.make(
  Rpc.make("request.create", { payload: LeaveRequest.CreateInput, success, error }),
  Rpc.make("request.get", { payload: { id }, success, error }),
  Rpc.make("request.list", {
    payload: Internal.SearchRequests,
    success: Api.page(success),
    error,
  }),
  Rpc.make("request.update", {
    payload: { id, input: LeaveRequest.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("request.submit", { payload: { id, version }, success, error }),
  Rpc.make("request.revise", { payload: { id, version }, success, error }),
  Rpc.make("request.cancel", { payload: { id, version }, success, error }),
  Rpc.make("request.confirm", {
    payload: { id, input: LeaveRequest.ConfirmInput, version },
    success,
    error,
  }),
  Rpc.make("request.calendar", {
    payload: LeaveRequest.CalendarInput,
    success: Schema.Array(LeaveRequest.Absence),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("leave-requests.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link LeaveRequestRpcs}, over `LeaveRequests`.
 *
 * @example
 * ```ts
 * import * as LeaveRequestRpc from "@thomasfosterau/effect-biz/hr/LeaveRequestRpc";
 * import * as LeaveRpc from "@thomasfosterau/effect-biz/hr/LeaveRpc";
 *
 * // Serve it with leave's own, and give the server both groups' handlers.
 * const rpcs = LeaveRpc.LeaveRpcs.merge(LeaveRequestRpc.LeaveRequestRpcs);
 *
 * console.log(rpcs.requests.has("leave-requests.request.submit")); // true
 * ```
 */
export const layer = LeaveRequestRpcs.toLayer({
  "leave-requests.request.create": (input) =>
    Internal.withRequests((requests) => requests.create(input)),
  "leave-requests.request.get": (payload) =>
    Internal.withRequests((requests) => requests.get(payload.id)),
  "leave-requests.request.list": Internal.findRequests,
  "leave-requests.request.update": (payload) =>
    Internal.withRequests((requests) =>
      requests.update(payload.id, payload.input, payload.version),
    ),
  "leave-requests.request.submit": (payload) =>
    Internal.withRequests((requests) => requests.submit(payload.id, payload.version)),
  "leave-requests.request.revise": (payload) =>
    Internal.withRequests((requests) => requests.revise(payload.id, payload.version)),
  "leave-requests.request.cancel": (payload) =>
    Internal.withRequests((requests) => requests.cancel(payload.id, payload.version)),
  "leave-requests.request.confirm": (payload) =>
    Internal.withRequests((requests) =>
      requests.confirm(payload.id, payload.input, payload.version),
    ),
  "leave-requests.request.calendar": (input) =>
    Internal.withRequests((requests) => requests.calendar(input)),
});
