/**
 * Leave over JSON:API, in a group of its own, for a host that keeps leave.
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
import * as Employee from "./Employee.js";
import * as Internal from "./internal/leaveApi.js";
import * as LeaveEntry from "./LeaveEntry.js";
import type * as LeaveLedger from "./LeaveLedger.js";
import * as LeaveType from "./LeaveType.js";
import type * as LeaveTypes from "./LeaveTypes.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const LeaveTypeResource = Resource.make("leave-types", {
  id: LeaveType.LeaveTypeId,
  attributes: {
    ...Struct.omit(LeaveType.LeaveType.fields, ["id", "audit"]),
    companyId: LeaveType.LeaveType.fields.companyId.pipe(equality),
    code: LeaveType.LeaveType.fields.code.pipe(equality),
    name: LeaveType.LeaveType.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const typeOf = (each: LeaveType.LeaveType) => ({
  type: "leave-types" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const LeaveTypeDocument = [
  MediaType.asJsonApi(
    LeaveTypeResource.document().annotate({ identifier: "LeaveTypeDocument" }),
    200,
  ),
] as const;

const typesQuery = JsonApiQuery.schema(LeaveTypeResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const LeaveEntryResource = Resource.make("leave-entries", {
  id: LeaveEntry.LeaveEntryId,
  attributes: {
    ...Struct.omit(LeaveEntry.LeaveEntry.fields, ["id", "audit"]),
    companyId: LeaveEntry.LeaveEntry.fields.companyId.pipe(equality),
    employeeId: LeaveEntry.LeaveEntry.fields.employeeId.pipe(equality),
    leaveTypeId: LeaveEntry.LeaveEntry.fields.leaveTypeId.pipe(equality),
    kind: LeaveEntry.LeaveEntry.fields.kind.pipe(equality),
    on: LeaveEntry.LeaveEntry.fields.on.pipe(range),
  },
  meta: JsonApi.Meta,
});

const entryOf = (each: LeaveEntry.LeaveEntry) => ({
  type: "leave-entries" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const LeaveEntryDocument = [
  MediaType.asJsonApi(
    LeaveEntryResource.document().annotate({ identifier: "LeaveEntryDocument" }),
    200,
  ),
] as const;

const entriesQuery = JsonApiQuery.schema(LeaveEntryResource, {
  filter: true,
  sort: ["on"],
  page: JsonApi.page,
  parameters: {},
});

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `LeaveTypes` and `LeaveLedger`. */
export const LeaveGroup = Group.make("leave")
  .add(
    Endpoint.create(LeaveTypeResource, {
      identifier: "leave-type.create",
      payload: JsonApi.createPayload("leave-types", LeaveType.CreateInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(LeaveTypeResource, { identifier: "leave-type.get", error: JsonApi.NotFound }),
    Endpoint.list(LeaveTypeResource, {
      identifier: "leave-type.list",
      query: typesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(LeaveTypeResource, {
      identifier: "leave-type.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("leave-types"),
          id: LeaveType.LeaveTypeId,
          attributes: LeaveType.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(LeaveTypeResource, "leave-type.archive", {
      path: "/leave-types/:id/archive",
      payload: JsonApi.VersionPayload,
      success: LeaveTypeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LeaveTypeResource, "leave-type.restore", {
      path: "/leave-types/:id/restore",
      payload: JsonApi.VersionPayload,
      success: LeaveTypeDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(LeaveEntryResource, "entry.accrue", {
      path: "/leave-entries/accrue",
      payload: JsonApi.actionPayload(LeaveEntry.AccrueInput.fields),
      success: JsonApi.actionPayload({ entries: Schema.Array(LeaveEntry.LeaveEntry) }),
      error: ruleErrors,
    }),
    Endpoint.create(LeaveEntryResource, {
      identifier: "entry.record",
      payload: JsonApi.createPayload("leave-entries", LeaveEntry.RecordInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.action(LeaveEntryResource, "entry.reverse", {
      path: "/leave-entries/:id/reverse",
      payload: JsonApi.actionPayload(LeaveEntry.ReverseInput.fields),
      success: LeaveEntryDocument,
      error: ruleErrors,
    }),
    Endpoint.list(LeaveEntryResource, {
      identifier: "entry.list",
      query: entriesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(LeaveEntryResource, "balance.list", {
      path: "/leave-balances",
      payload: JsonApi.actionPayload({ employeeId: Employee.EmployeeId, ...Internal.AsOf.fields }),
      success: JsonApi.actionPayload({ balances: Schema.Array(LeaveEntry.Balance) }),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(LeaveEntryResource, "balance.statement", {
      path: "/leave-balances/statement",
      payload: JsonApi.actionPayload({
        employeeId: Employee.EmployeeId,
        ...LeaveEntry.StatementInput.fields,
      }),
      success: JsonApi.actionPayload(LeaveEntry.Statement.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(LeaveEntryResource, "balance.liability", {
      path: "/leave-balances/liability",
      payload: JsonApi.actionPayload(Internal.AsOf.fields),
      success: JsonApi.actionPayload({ liabilities: Schema.Array(LeaveEntry.Liability) }),
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const typeDocument = Effect.map((each: LeaveType.LeaveType) => Handlers.data(typeOf(each)));

const entryDocument = Effect.map((each: LeaveEntry.LeaveEntry) => Handlers.data(entryOf(each)));

/**
 * The handlers of {@link LeaveGroup}, over `LeaveTypes` and `LeaveLedger`. The
 * host implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as HrHttpApi from "@thomasfosterau/effect-biz/hr/HttpApi";
 * import * as LeaveHttpApi from "@thomasfosterau/effect-biz/hr/LeaveHttpApi";
 *
 * const HostApi = HttpApi.make("host").add(HrHttpApi.HrGroup).add(LeaveHttpApi.LeaveGroup);
 *
 * export const LeaveLive = HttpApiBuilder.group(HostApi, "leave", (handlers) =>
 *   handlers.handleAll(LeaveHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/leave-entries"]?.post?.operationId); // "leave.entry.record"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof LeaveGroup,
  LeaveLedger.LeaveLedger | LeaveTypes.LeaveTypes | Api.CallerServices
> = {
  "leave-type.create": ({ payload }) =>
    Internal.withTypes((types) => types.create(payload.data.attributes)).pipe(typeDocument),
  "leave-type.get": ({ params }) =>
    Internal.withTypes((types) => types.get(params.id)).pipe(typeDocument),
  "leave-type.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLeaveTypes, query);
      const page = yield* Internal.findTypes(request);

      return JsonApi.collectionOf(
        page,
        typeOf,
        "/leave-types",
        JsonApiQuery.canonicalPairs(typesQuery)(query),
      );
    }),
  "leave-type.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withTypes((types) => types.update(params.id, data.attributes, data.meta.version)),
    ).pipe(typeDocument),
  "leave-type.archive": ({ params, payload: { meta } }) =>
    Internal.withTypes((types) => types.archive(params.id, meta.version)).pipe(typeDocument),
  "leave-type.restore": ({ params, payload: { meta } }) =>
    Internal.withTypes((types) => types.restore(params.id, meta.version)).pipe(typeDocument),
  "entry.accrue": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withLedger((ledger) => ledger.accrue(meta)),
      (entries) => ({ meta: { entries } }),
    ),
  "entry.record": ({ payload }) =>
    Internal.withLedger((ledger) => ledger.record(payload.data.attributes)).pipe(entryDocument),
  "entry.reverse": ({ params, payload: { meta } }) =>
    Internal.withLedger((ledger) => ledger.reverse(params.id, meta)).pipe(entryDocument),
  "entry.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListEntries, query);
      const page = yield* Internal.findEntries(request);

      return JsonApi.collectionOf(
        page,
        entryOf,
        "/leave-entries",
        JsonApiQuery.canonicalPairs(entriesQuery)(query),
      );
    }),
  "balance.list": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withLedger((ledger) => ledger.balances(meta.employeeId, meta.asOf)),
      (balances) => ({ meta: { balances } }),
    ),
  "balance.statement": ({
    payload: {
      meta: { employeeId, ...input },
    },
  }) =>
    Effect.map(
      Internal.withLedger((ledger) => ledger.statement(employeeId, input)),
      (meta) => ({ meta }),
    ),
  "balance.liability": ({ payload: { meta } }) =>
    Effect.map(Internal.liabilityOn(meta), (liabilities) => ({ meta: { liabilities } })),
};
