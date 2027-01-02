/**
 * Payroll over JSON:API: a company's pay calendars with their periods, its
 * pay items with how they are treated, and its employees' pay setups.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link payrollHandlers} for an example.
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
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as JsonApi from "../JsonApi.js";
import * as Internal from "./internal/api.js";
import * as PayCalendar from "./PayCalendar.js";
import type * as PayCalendars from "./PayCalendars.js";
import * as PayItem from "./PayItem.js";
import type * as PayItems from "./PayItems.js";
import * as PayrollRules from "./PayrollRules.js";
import * as PaySetup from "./PaySetup.js";
import type * as PaySetups from "./PaySetups.js";

const equality = Filter.able(["eq", "in"]);

const CalendarResource = Resource.make("pay-calendars", {
  id: PayCalendar.PayCalendarId,
  attributes: {
    ...Struct.omit(PayCalendar.PayCalendar.fields, ["id", "audit"]),
    companyId: PayCalendar.PayCalendar.fields.companyId.pipe(equality),
    code: PayCalendar.PayCalendar.fields.code.pipe(equality),
    name: PayCalendar.PayCalendar.fields.name.pipe(equality),
    frequency: PayCalendar.PayCalendar.fields.frequency.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const calendarOf = (each: PayCalendar.PayCalendar) => ({
  type: "pay-calendars" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const CalendarDocument = [
  MediaType.asJsonApi(
    CalendarResource.document().annotate({ identifier: "PayCalendarDocument" }),
    200,
  ),
] as const;

const calendarsQuery = JsonApiQuery.schema(CalendarResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const ItemResource = Resource.make("pay-items", {
  id: PayItem.PayItemId,
  attributes: {
    ...Struct.omit(PayItem.PayItem.fields, ["id", "audit"]),
    companyId: PayItem.PayItem.fields.companyId.pipe(equality),
    code: PayItem.PayItem.fields.code.pipe(equality),
    name: PayItem.PayItem.fields.name.pipe(equality),
    kind: PayItem.PayItem.fields.kind.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const itemOf = (each: PayItem.PayItem) => ({
  type: "pay-items" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ItemDocument = [
  MediaType.asJsonApi(ItemResource.document().annotate({ identifier: "PayItemDocument" }), 200),
] as const;

const itemsQuery = JsonApiQuery.schema(ItemResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const SetupResource = Resource.make("pay-setups", {
  id: PaySetup.PaySetup.fields.id,
  attributes: Struct.omit(PaySetup.PaySetup.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const setupOf = (each: PaySetup.PaySetup) => ({
  type: "pay-setups" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const SetupDocument = [
  MediaType.asJsonApi(SetupResource.document().annotate({ identifier: "PaySetupDocument" }), 200),
] as const;

const changeErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `PayCalendars`, `PayItems` and `PaySetups`. */
export const PayrollGroup = Group.make("payroll")
  .add(
    Endpoint.create(CalendarResource, {
      identifier: "pay-calendar.create",
      payload: JsonApi.createPayload("pay-calendars", PayCalendar.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(CalendarResource, { identifier: "pay-calendar.get", error: JsonApi.NotFound }),
    Endpoint.list(CalendarResource, {
      identifier: "pay-calendar.list",
      query: calendarsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(CalendarResource, {
      identifier: "pay-calendar.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("pay-calendars"),
          id: PayCalendar.PayCalendarId,
          attributes: PayCalendar.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(CalendarResource, "pay-calendar.archive", {
      path: "/pay-calendars/:id/archive",
      payload: JsonApi.VersionPayload,
      success: CalendarDocument,
      error: changeErrors,
    }),
    Endpoint.action(CalendarResource, "pay-calendar.restore", {
      path: "/pay-calendars/:id/restore",
      payload: JsonApi.VersionPayload,
      success: CalendarDocument,
      error: changeErrors,
    }),
    Endpoint.action(CalendarResource, "pay-calendar.periods", {
      path: "/pay-calendars/:id/periods",
      payload: JsonApi.actionPayload({ days: PayCalendar.Days }),
      success: JsonApi.actionPayload(Internal.listedPeriods),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.create(ItemResource, {
      identifier: "pay-item.create",
      payload: JsonApi.createPayload("pay-items", PayItem.CreateInput),
      idempotency: true,
      error: [...changeErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(ItemResource, { identifier: "pay-item.get", error: JsonApi.NotFound }),
    Endpoint.list(ItemResource, {
      identifier: "pay-item.list",
      query: itemsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ItemResource, {
      identifier: "pay-item.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("pay-items"),
          id: PayItem.PayItemId,
          attributes: PayItem.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: changeErrors,
    }),
    Endpoint.action(ItemResource, "pay-item.archive", {
      path: "/pay-items/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ItemDocument,
      error: changeErrors,
    }),
    Endpoint.action(ItemResource, "pay-item.restore", {
      path: "/pay-items/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ItemDocument,
      error: changeErrors,
    }),
    Endpoint.action(ItemResource, "pay-item.treatment", {
      path: "/pay-items/:id/treatment",
      payload: JsonApi.actionPayload(Internal.treatmentRequest),
      success: JsonApi.actionPayload(PayrollRules.PayItemTreatment.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.list(SetupResource, {
      identifier: "pay-setup.get",
      path: "/employees/:id/pay-setup",
      params: { id: PaySetup.PaySetup.fields.id },
      error: JsonApi.NotFound,
    }),
    Endpoint.action(SetupResource, "pay-setup.set", {
      method: "PATCH",
      path: "/employees/:id/pay-setup",
      payload: JsonApi.actionPayload({
        ...PaySetup.SetInput.fields,
        // None for what is not there yet.
        version: Schema.optionalKey(Audit.Version),
      }),
      success: SetupDocument,
      error: changeErrors,
    }),
    Endpoint.action(SetupResource, "pay-setup.period-pay", {
      path: "/employees/:id/period-pay",
      payload: JsonApi.actionPayload(Internal.periodPayRequest),
      success: JsonApi.actionPayload(PaySetup.PeriodPay.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const calendarDocument = Effect.map((each: PayCalendar.PayCalendar) =>
  Handlers.data(calendarOf(each)),
);
const itemDocument = Effect.map((each: PayItem.PayItem) => Handlers.data(itemOf(each)));

/**
 * The handlers of {@link PayrollGroup}, for the host to implement the group
 * with in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PayrollHttpApi from "@thomasfosterau/effect-biz/payroll/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(PayrollHttpApi.PayrollGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PayrollLive = HttpApiBuilder.group(HostApi, "payroll", (handlers) =>
 *   handlers.handleAll(PayrollHttpApi.payrollHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/pay-calendars/{id}/periods"]?.post?.operationId); // "payroll.pay-calendar.periods"
 * ```
 */
export const payrollHandlers: JsonApi.HandlersOf<
  typeof PayrollGroup,
  PayCalendars.PayCalendars | PayItems.PayItems | PaySetups.PaySetups | Api.CallerServices
> = {
  "pay-calendar.create": ({ payload }) =>
    Internal.withPayCalendars((calendars) => calendars.create(payload.data.attributes)).pipe(
      calendarDocument,
    ),
  "pay-calendar.get": ({ params }) =>
    Internal.withPayCalendars((calendars) => calendars.get(params.id)).pipe(calendarDocument),
  "pay-calendar.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPayCalendars, query);
      const page = yield* Internal.findPayCalendars(request);

      return JsonApi.collectionOf(
        page,
        calendarOf,
        "/pay-calendars",
        JsonApiQuery.canonicalPairs(calendarsQuery)(query),
      );
    }),
  "pay-calendar.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPayCalendars((calendars) =>
        calendars.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(calendarDocument),
  "pay-calendar.archive": ({ params, payload: { meta } }) =>
    Internal.withPayCalendars((calendars) => calendars.archive(params.id, meta.version)).pipe(
      calendarDocument,
    ),
  "pay-calendar.restore": ({ params, payload: { meta } }) =>
    Internal.withPayCalendars((calendars) => calendars.restore(params.id, meta.version)).pipe(
      calendarDocument,
    ),
  "pay-calendar.periods": ({ params, payload: { meta } }) =>
    Effect.map(Internal.periodsOf(params.id, meta.days), (periods) => ({ meta: periods })),
  "pay-item.create": ({ payload }) =>
    Internal.withPayItems((items) => items.create(payload.data.attributes)).pipe(itemDocument),
  "pay-item.get": ({ params }) =>
    Internal.withPayItems((items) => items.get(params.id)).pipe(itemDocument),
  "pay-item.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPayItems, query);
      const page = yield* Internal.findPayItems(request);

      return JsonApi.collectionOf(
        page,
        itemOf,
        "/pay-items",
        JsonApiQuery.canonicalPairs(itemsQuery)(query),
      );
    }),
  "pay-item.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPayItems((items) => items.update(params.id, data.attributes, data.meta.version)),
    ).pipe(itemDocument),
  "pay-item.archive": ({ params, payload: { meta } }) =>
    Internal.withPayItems((items) => items.archive(params.id, meta.version)).pipe(itemDocument),
  "pay-item.restore": ({ params, payload: { meta } }) =>
    Internal.withPayItems((items) => items.restore(params.id, meta.version)).pipe(itemDocument),
  "pay-item.treatment": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withPayItems((items) => items.treatment(params.id, meta.paidOn)),
      (treatment) => ({ meta: treatment }),
    ),
  "pay-setup.get": ({ params }) =>
    Effect.map(
      Internal.withPaySetups((setups) => setups.get(params.id)),
      (setup) => Handlers.collection(Array.map(Option.toArray(setup), setupOf)),
    ),
  "pay-setup.set": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withPaySetups((setups) =>
        setups.set(params.id, Struct.omit(meta, ["version"]), meta.version),
      ),
      (setup) => Handlers.data(setupOf(setup)),
    ),
  "pay-setup.period-pay": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withPaySetups((setups) => setups.periodPay(params.id, meta.on)),
      (pay) => ({ meta: pay }),
    ),
};
