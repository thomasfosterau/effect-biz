import * as Payroll from "@thomasfosterau/effect-biz-orm/payroll/Payroll";
import * as PayCalendarEvent from "@thomasfosterau/effect-biz/payroll/PayCalendarEvent";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItemEvent from "@thomasfosterau/effect-biz/payroll/PayItemEvent";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PaySetupEvent from "@thomasfosterau/effect-biz/payroll/PaySetupEvent";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

// What people are paid, and how, is for admins.
export const payroll = Module.make({
  catalogues: [PayCalendars.actions, PayItems.actions, PaySetups.actions],
  systems: [Payroll.lookUp],
  trail: Array.flatten([
    PayCalendarEvent.auditTrail,
    PayItemEvent.auditTrail,
    PaySetupEvent.auditTrail,
  ]),
});
