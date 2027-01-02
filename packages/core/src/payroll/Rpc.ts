/**
 * Payroll over `effect/rpc`: the same commands and queries as over HTTP.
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
import * as Internal from "./internal/api.js";
import * as PayCalendar from "./PayCalendar.js";
import * as PayItem from "./PayItem.js";
import * as PayrollRules from "./PayrollRules.js";
import * as PaySetup from "./PaySetup.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const calendarId = PayCalendar.PayCalendarId;
const itemId = PayItem.PayItemId;
const employeeId = PaySetup.PaySetup.fields.id;

/** Every command and query of `PayCalendars`, `PayItems` and `PaySetups`. */
export const PayrollRpcs = RpcGroup.make(
  Rpc.make("pay-calendar.create", {
    payload: PayCalendar.CreateInput,
    success: PayCalendar.PayCalendar,
    error,
  }),
  Rpc.make("pay-calendar.get", {
    payload: { id: calendarId },
    success: PayCalendar.PayCalendar,
    error,
  }),
  Rpc.make("pay-calendar.list", {
    payload: Internal.ListPayCalendars,
    success: Api.page(PayCalendar.PayCalendar),
    error,
  }),
  Rpc.make("pay-calendar.update", {
    payload: { id: calendarId, input: PayCalendar.UpdateInput, version },
    success: PayCalendar.PayCalendar,
    error,
  }),
  Rpc.make("pay-calendar.archive", {
    payload: { id: calendarId, version },
    success: PayCalendar.PayCalendar,
    error,
  }),
  Rpc.make("pay-calendar.restore", {
    payload: { id: calendarId, version },
    success: PayCalendar.PayCalendar,
    error,
  }),
  Rpc.make("pay-calendar.periods", {
    payload: { id: calendarId, days: PayCalendar.Days },
    success: Schema.Struct(Internal.listedPeriods),
    error,
  }),
  Rpc.make("pay-item.create", { payload: PayItem.CreateInput, success: PayItem.PayItem, error }),
  Rpc.make("pay-item.get", { payload: { id: itemId }, success: PayItem.PayItem, error }),
  Rpc.make("pay-item.list", {
    payload: Internal.ListPayItems,
    success: Api.page(PayItem.PayItem),
    error,
  }),
  Rpc.make("pay-item.update", {
    payload: { id: itemId, input: PayItem.UpdateInput, version },
    success: PayItem.PayItem,
    error,
  }),
  Rpc.make("pay-item.archive", {
    payload: { id: itemId, version },
    success: PayItem.PayItem,
    error,
  }),
  Rpc.make("pay-item.restore", {
    payload: { id: itemId, version },
    success: PayItem.PayItem,
    error,
  }),
  Rpc.make("pay-item.treatment", {
    payload: { id: itemId, ...Internal.treatmentRequest },
    success: PayrollRules.PayItemTreatment,
    error,
  }),
  Rpc.make("pay-setup.get", {
    payload: { id: employeeId },
    success: Schema.OptionFromNullOr(PaySetup.PaySetup),
    error,
  }),
  Rpc.make("pay-setup.set", {
    payload: { id: employeeId, input: PaySetup.SetInput, version },
    success: PaySetup.PaySetup,
    error,
  }),
  Rpc.make("pay-setup.period-pay", {
    payload: { id: employeeId, ...Internal.periodPayRequest },
    success: PaySetup.PeriodPay,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("payroll.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link PayrollRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PayrollRpc from "@thomasfosterau/effect-biz/payroll/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PayrollRpc.PayrollRpcs).pipe(
 *   Layer.provide(PayrollRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PayrollRpc.PayrollRpcs.requests.has("payroll.pay-calendar.periods")); // true
 * ```
 */
export const layer = PayrollRpcs.toLayer({
  "payroll.pay-calendar.create": (input) =>
    Internal.withPayCalendars((calendars) => calendars.create(input)),
  "payroll.pay-calendar.get": ({ id }) =>
    Internal.withPayCalendars((calendars) => calendars.get(id)),
  "payroll.pay-calendar.list": Internal.findPayCalendars,
  "payroll.pay-calendar.update": ({ id, input, version: read }) =>
    Internal.withPayCalendars((calendars) => calendars.update(id, input, read)),
  "payroll.pay-calendar.archive": ({ id, version: read }) =>
    Internal.withPayCalendars((calendars) => calendars.archive(id, read)),
  "payroll.pay-calendar.restore": ({ id, version: read }) =>
    Internal.withPayCalendars((calendars) => calendars.restore(id, read)),
  "payroll.pay-calendar.periods": ({ id, days }) => Internal.periodsOf(id, days),
  "payroll.pay-item.create": (input) => Internal.withPayItems((items) => items.create(input)),
  "payroll.pay-item.get": ({ id }) => Internal.withPayItems((items) => items.get(id)),
  "payroll.pay-item.list": Internal.findPayItems,
  "payroll.pay-item.update": ({ id, input, version: read }) =>
    Internal.withPayItems((items) => items.update(id, input, read)),
  "payroll.pay-item.archive": ({ id, version: read }) =>
    Internal.withPayItems((items) => items.archive(id, read)),
  "payroll.pay-item.restore": ({ id, version: read }) =>
    Internal.withPayItems((items) => items.restore(id, read)),
  "payroll.pay-item.treatment": ({ id, paidOn }) =>
    Internal.withPayItems((items) => items.treatment(id, paidOn)),
  "payroll.pay-setup.get": ({ id }) => Internal.withPaySetups((setups) => setups.get(id)),
  "payroll.pay-setup.set": ({ id, input, version: read }) =>
    Internal.withPaySetups((setups) => setups.set(id, input, read)),
  "payroll.pay-setup.period-pay": ({ id, on }) =>
    Internal.withPaySetups((setups) => setups.periodPay(id, on)),
});
