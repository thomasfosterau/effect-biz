/** The tables of payroll, declared once. */

import * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields: calendar } = PayCalendar.PayCalendar;
const { fields: item } = PayItem.PayItem;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const calendars = declare.entity("payroll_pay_calendars", PayCalendar.PayCalendarId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(calendar.code),
    name: declare.text(calendar.name),
    frequency: declare.text(calendar.frequency),
    startsOn: declare.text(calendar.startsOn),
    paymentOffset: declare.integer(calendar.paymentOffset),
  });
  const items = declare.entity("payroll_pay_items", PayItem.PayItemId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(item.code),
    name: declare.text(item.name),
    kind: declare.text(item.kind),
    category: declare.text(PayItem.Reference).nullable(),
    calculation: declare.json(item.calculation),
  });
  const setups = declare.entity("payroll_pay_setups", Employee.EmployeeId, {
    companyId: declare.id(Tenancy.CompanyId),
    recurring: declare.json(PaySetup.PaySetup.fields.recurring),
    split: declare.json(PaySetup.Split).nullable(),
    fundMember: declare.text(Schema.String).nullable(),
    declaration: declare.json(Schema.Json).nullable(),
  });
  return {
    calendars,
    items,
    setups,
    indexes: [
      ...declare.findIndexes(calendars, { name: "text" }),
      declare.index(
        calendars,
        "code_key",
        [calendars.tenantId, calendars.companyId, lower(calendars.code)],
        { unique: true },
      ),
      ...declare.findIndexes(items, { name: "text" }),
      declare.index(items, "code_key", [items.tenantId, items.companyId, lower(items.code)], {
        unique: true,
      }),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "payroll",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_payroll",
      declared: Effect.map(tables, ({ calendars, items, indexes, setups }) => [
        calendars,
        items,
        setups,
        ...indexes,
      ]),
    },
  ],
});
