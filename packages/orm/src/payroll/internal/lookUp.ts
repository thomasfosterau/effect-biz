/** What this module reads of others. */

import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import type { LookUp } from "../../LookUp.js";

/** Reads whom it pays, on which terms, and into which accounts. */
export const payrollLookUp: LookUp = {
  name: "payroll.look-up",
  actions: [
    Employees.actions.action("read"),
    EmploymentContracts.actions.action("list"),
    PayeeAccounts.actions.action("read"),
  ],
};
