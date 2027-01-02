/**
 * Leave requests over JSON:API, in a group of their own, for a host that lets
 * people ask for leave.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`.
 *
 * See {@link handlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as Department from "./Department.js";
import * as Employee from "./Employee.js";
import * as Internal from "./internal/leaveRequestApi.js";
import * as LeaveRequest from "./LeaveRequest.js";
import type * as LeaveRequests from "./LeaveRequests.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields } = LeaveRequest.LeaveRequest;

const LeaveRequestResource = Resource.make("leave-requests", {
  id: LeaveRequest.LeaveRequestId,
  attributes: {
    ...Struct.omit(fields, ["id", "audit"]),
    companyId: fields.companyId.pipe(equality),
    employeeId: fields.employeeId.pipe(equality),
    leaveTypeId: fields.leaveTypeId.pipe(equality),
    status: fields.status.pipe(equality),
    from: fields.from.pipe(range),
    to: fields.to.pipe(range),
  },
  meta: JsonApi.Meta,
});

const requestOf = (each: LeaveRequest.LeaveRequest) => ({
  type: "leave-requests" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const LeaveRequestDocument = [
  MediaType.asJsonApi(
    LeaveRequestResource.document().annotate({ identifier: "LeaveRequestDocument" }),
    200,
  ),
] as const;

const requestsQuery = JsonApiQuery.schema(LeaveRequestResource, {
  filter: true,
  sort: ["from"],
  page: JsonApi.page,
  parameters: {
    departmentId: Schema.optionalKey(Department.DepartmentId),
    // Who may list their own gives this: a filter says nothing of whose they ask for.
    employeeId: Schema.optionalKey(Employee.EmployeeId),
  },
});

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `LeaveRequests`. */
export const LeaveRequestGroup = Group.make("leave-requests")
  .add(
    Endpoint.create(LeaveRequestResource, {
      identifier: "request.create",
      payload: JsonApi.createPayload("leave-requests", LeaveRequest.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(LeaveRequestResource, { identifier: "request.get", error: JsonApi.NotFound }),
    Endpoint.list(LeaveRequestResource, {
      identifier: "request.list",
      query: requestsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(LeaveRequestResource, {
      identifier: "request.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("leave-requests"),
          id: LeaveRequest.LeaveRequestId,
          attributes: LeaveRequest.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(LeaveRequestResource, "request.submit", {
      path: "/leave-requests/:id/submit",
      payload: JsonApi.VersionPayload,
      success: LeaveRequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LeaveRequestResource, "request.revise", {
      path: "/leave-requests/:id/revise",
      payload: JsonApi.VersionPayload,
      success: LeaveRequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LeaveRequestResource, "request.cancel", {
      path: "/leave-requests/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: LeaveRequestDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LeaveRequestResource, "request.confirm", {
      path: "/leave-requests/:id/confirm",
      payload: JsonApi.actionPayload({ version, ...LeaveRequest.ConfirmInput.fields }),
      success: LeaveRequestDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(LeaveRequestResource, "request.calendar", {
      path: "/leave-requests/calendar",
      payload: JsonApi.actionPayload(LeaveRequest.CalendarInput.fields),
      success: JsonApi.actionPayload({ absences: Schema.Array(LeaveRequest.Absence) }),
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const requestDocument = Effect.map((each: LeaveRequest.LeaveRequest) =>
  Handlers.data(requestOf(each)),
);

/**
 * The handlers of {@link LeaveRequestGroup}, over `LeaveRequests`. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as LeaveRequestHttpApi from "@thomasfosterau/effect-biz/hr/LeaveRequestHttpApi";
 *
 * const HostApi = HttpApi.make("host").add(LeaveRequestHttpApi.LeaveRequestGroup);
 *
 * export const LeaveRequestsLive = HttpApiBuilder.group(HostApi, "leave-requests", (handlers) =>
 *   handlers.handleAll(LeaveRequestHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/leave-requests"]?.post?.operationId); // "leave-requests.request.create"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof LeaveRequestGroup,
  LeaveRequests.LeaveRequests | Api.CallerServices
> = {
  "request.create": ({ payload }) =>
    Internal.withRequests((requests) => requests.create(payload.data.attributes)).pipe(
      requestDocument,
    ),
  "request.get": ({ params }) =>
    Internal.withRequests((requests) => requests.get(params.id)).pipe(requestDocument),
  "request.list": ({ query }) =>
    Effect.gen(function* () {
      const { departmentId, employeeId } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListRequests, query);
      const page = yield* Internal.findRequests({
        ...request,
        holding: {
          ...(departmentId !== undefined && { departmentIds: [departmentId] }),
          ...(employeeId !== undefined && { employeeIds: [employeeId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        requestOf,
        "/leave-requests",
        JsonApiQuery.canonicalPairs(requestsQuery)(query),
      );
    }),
  "request.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withRequests((requests) =>
        requests.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(requestDocument),
  "request.submit": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.submit(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request.revise": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.revise(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request.cancel": ({ params, payload: { meta } }) =>
    Internal.withRequests((requests) => requests.cancel(params.id, meta.version)).pipe(
      requestDocument,
    ),
  "request.confirm": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withRequests((requests) => requests.confirm(params.id, input, read)).pipe(
      requestDocument,
    ),
  "request.calendar": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRequests((requests) => requests.calendar(meta)),
      (absences) => ({ meta: { absences } }),
    ),
};
