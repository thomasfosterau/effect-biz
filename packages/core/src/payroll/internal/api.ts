/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as PayCalendar from "../PayCalendar.js";
import * as PayCalendars from "../PayCalendars.js";
import * as PayItem from "../PayItem.js";
import * as PayItems from "../PayItems.js";
import * as PaySetups from "../PaySetups.js";

/** What a list of pay calendars may be filtered and sorted by. */
export const ListPayCalendars = Api.listRequest({
  filter: Struct.pick(PayCalendar.PayCalendar.fields, ["companyId", "code", "name", "frequency"]),
  range: {},
  sort: ["code", "name"],
});

/** What a list of pay items may be filtered and sorted by. */
export const ListPayItems = Api.listRequest({
  filter: Struct.pick(PayItem.PayItem.fields, ["companyId", "code", "name", "kind"]),
  range: {},
  sort: ["code", "name"],
});

/** The day that an item is paid, which its treatment depends on. */
export const treatmentRequest = { paidOn: CalendarDate.CalendarDate };

/** The periods of a calendar. */
export const listedPeriods = { periods: Schema.Array(PayCalendar.PayPeriod) };

/** Runs a call of `PayCalendars` as the caller. */
export const withPayCalendars = <A, E extends BizError.BizError, R>(
  call: (calendars: PayCalendars.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PayCalendars.PayCalendars.use(call));

/** Runs a list of pay calendars. */
export const findPayCalendars = ({ query, page }: typeof ListPayCalendars.Type) =>
  withPayCalendars((calendars) => calendars.find(query, page));

/** Lists the periods of a pay calendar. */
export const periodsOf = (id: PayCalendar.PayCalendarId, days: PayCalendar.Days) =>
  Effect.map(
    withPayCalendars((calendars) => calendars.periods(id, days)),
    (periods) => ({ periods }),
  );

/** Runs a call of `PayItems` as the caller. */
export const withPayItems = <A, E extends BizError.BizError, R>(
  call: (items: PayItems.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PayItems.PayItems.use(call));

/** Runs a list of pay items. */
export const findPayItems = ({ query, page }: typeof ListPayItems.Type) =>
  withPayItems((items) => items.find(query, page));

/** Any day of the period to work out. */
export const periodPayRequest = { on: CalendarDate.CalendarDate };

/** Runs a call of `PaySetups` as the caller. */
export const withPaySetups = <A, E extends BizError.BizError, R>(
  call: (setups: PaySetups.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PaySetups.PaySetups.use(call));
