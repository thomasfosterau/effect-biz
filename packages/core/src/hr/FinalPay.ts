/**
 * What payroll settles with somebody who leaves.
 *
 * @module
 */

import * as CalendarDate from "../CalendarDate.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as LeaveEntry from "./LeaveEntry.js";

/**
 * What a last pay is worked out from, as it is known now: read it again when
 * `hr.employee.updated` names the `endsOn` or the `departure`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as FinalPay from "@thomasfosterau/effect-biz/hr/FinalPay";
 *
 * const finalPay = Schema.decodeUnknownSync(FinalPay.FinalPay)({
 *   employeeId: "0190a6e4-1c2d-7abc-8def-000000000001",
 *   companyId: "0190a6e4-1c2d-7abc-8def-000000000002",
 *   endsOn: "2026-06-30",
 *   departure: { kind: "redundancy", reason: null },
 *   terms: null,
 *   leave: [],
 * });
 * console.log(finalPay.endsOn); // "2026-06-30"
 * ```
 */
export const FinalPay = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The company that employed them. */
  companyId: Tenancy.CompanyId,
  /** Their last day. */
  endsOn: CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment")),
  /** Why they left, where that was given. */
  departure: Schema.OptionFromNullOr(Employee.Departure).pipe(PersonalData.annotate("employment")),
  /** The terms on their last day, the notice included, where a contract covers it. */
  terms: Schema.OptionFromNullOr(EmploymentContract.Terms).pipe(
    PersonalData.annotate("employment"),
  ),
  /**
   * The leave there is at the end of their last day, of each type that is
   * paid out (`LeaveType.isPaidOut`).
   */
  leave: Schema.Array(LeaveEntry.Balance).pipe(PersonalData.annotate("employment")),
});

/** What a last pay is worked out from. */
export type FinalPay = typeof FinalPay.Type;
