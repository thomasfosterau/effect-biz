/**
 * The leave request model: days that somebody asks to be away, and what came
 * of it.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is submitted |
 * | `submitted` | it is approved or rejected |
 * | `approved` | the leave was paid, or is given up |
 * | `rejected` | it is made a draft again |
 * | `taken` | it stays so: payroll has paid it |
 * | `cancelled` | it stays so |
 *
 * See {@link awayOn} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Department from "./Department.js";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as LeaveEntry from "./LeaveEntry.js";
import * as LeaveType from "./LeaveType.js";

/** The kind of entity a request is: what errors, events, approval policies and attachments name. */
export const ENTITY = "LeaveRequest";

/** The id of a request. */
export const LeaveRequestId = Id.make("LeaveRequestId");

/** The id of a request. */
export type LeaveRequestId = typeof LeaveRequestId.Type;

/** What has become of a request. */
export const Status = Schema.Literals([
  "draft",
  "submitted",
  "approved",
  "rejected",
  "taken",
  "cancelled",
]);

/** What has become of a request. */
export type Status = typeof Status.Type;

/** The most days that one request may be of, from its first to its last. */
export const maxDays = 366;

/** The days of a request, both the first and the last included. */
export const Span = EmploymentContract.Days.check(
  Schema.makeFilter(({ from, to }) => CalendarDate.daysBetween(from, to) < maxDays, {
    identifier: "LeaveSpan",
    title: "Days of leave",
    description: "Some days on end, of a year at most",
    expected: `at most ${maxDays} days`,
  }),
);

/** The days of a request. */
export type Span = typeof Span.Type;

const MoreThanZero = EmploymentContract.Hours.check(
  Schema.makeFilter((hours) => BigDecimal.isPositive(hours), {
    identifier: "HoursAway",
    title: "Hours away",
    description: "Hours, more than zero",
    expected: "more than zero hours",
  }),
);

/** A day of which somebody is away for a part. */
export const PartDay = Schema.Struct({
  /** The day. */
  on: CalendarDate.CalendarDate,
  /** The hours they are away. */
  hours: MoreThanZero,
});

/** A day of which somebody is away for a part. */
export type PartDay = typeof PartDay.Type;

const PartDays = Schema.Array(PartDay);

/** A day that is worked, and for which leave is taken. */
export const DayAway = Schema.Struct({
  /** The day. */
  on: CalendarDate.CalendarDate,
  /** The ordinary hours of it that they are away. */
  hours: EmploymentContract.Hours,
  /** How much leave it takes, in what the leave type is counted in. */
  amount: LeaveEntry.Amount,
});

/** A day for which leave is taken. */
export type DayAway = typeof DayAway.Type;

/** When something was done, and by whom. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
});

/** When something was done, and by whom. */
export type Mark = typeof Mark.Type;

/** An approval that is waited for. */
export const Submission = Schema.Struct({
  /** The request of the workflow module. */
  requestId: ApprovalRequest.RequestId,
  ...Mark.fields,
});

/** An approval that is waited for. */
export type Submission = typeof Submission.Type;

/** What payroll paid the leave by. */
export const Taken = Schema.Struct({
  ...Mark.fields,
  /** What it was paid by, such as a pay run. */
  source: Schema.OptionFromNullOr(EntityRef.EntityRef),
});

/** What payroll paid the leave by. */
export type Taken = typeof Taken.Type;

const Note = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  PersonalData.annotate("sensitive-health"),
);

/** Days that somebody asks to be away. A certificate is an attachment of it, by core's `Attachments`. */
export class LeaveRequest extends Schema.Class<LeaveRequest, { readonly brand: unique symbol }>(
  "@effect-biz/hr/LeaveRequest/LeaveRequest",
)({
  /** Its id. */
  id: LeaveRequestId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** The last day. */
  to: CalendarDate.CalendarDate,
  /** Those days of it on which they are away for a part only. */
  partDays: PartDays,
  /**
   * The days that leave is taken for: those worked, without public holidays.
   * They are worked out again whenever it changes, until it is submitted.
   */
  days: Schema.Array(DayAway).pipe(PersonalData.annotate("employment")),
  /** Why. */
  note: Schema.OptionFromNullOr(Note),
  /** What has become of it: always {@link statusOf}. */
  status: Status,
  /**
   * How much less than that there was when it was submitted, where the leave
   * type warns of it, for whoever approves it.
   */
  shortBy: Schema.OptionFromNullOr(LeaveEntry.Amount).pipe(PersonalData.annotate("employment")),
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(Submission),
  /** When it was approved. */
  approved: Schema.OptionFromNullOr(Mark),
  /** When it was rejected. Why is in its approval request. */
  rejected: Schema.OptionFromNullOr(Mark),
  /** When payroll paid it. */
  taken: Schema.OptionFromNullOr(Taken),
  /** When it was given up. */
  cancelled: Schema.OptionFromNullOr(Mark),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a request's status is worked out from. */
export type Progress = Pick<
  LeaveRequest,
  "submission" | "approved" | "rejected" | "taken" | "cancelled"
>;

/**
 * What has become of a request, by what was done to it.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
 *
 * const none = Option.none();
 * const draft = { submission: none, approved: none, rejected: none, taken: none, cancelled: none };
 * console.log(LeaveRequest.statusOf(draft)); // "draft"
 * ```
 */
export const statusOf = ({
  submission,
  approved,
  rejected,
  taken,
  cancelled,
}: Progress): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  if (Option.isSome(taken)) return "taken";
  if (Option.isSome(approved)) return "approved";
  if (Option.isSome(rejected)) return "rejected";
  return Option.isSome(submission) ? "submitted" : "draft";
};

const areInside = ({
  from,
  to,
  partDays = [],
}: Span & { readonly partDays?: ReadonlyArray<PartDay> }) =>
  Array.every(partDays, ({ on }) => from <= on && on <= to) &&
  Array.dedupeWith(partDays, (one, other) => one.on === other.on).length === partDays.length;

/** What a new request is made of. */
export const CreateInput = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** The last day. */
  to: CalendarDate.CalendarDate,
  /** Those days of it on which they are away for a part only, each once. */
  partDays: Schema.optionalKey(PartDays),
  /** Why. */
  note: Schema.optionalKey(Note),
}).check(
  Schema.makeFilter((input) => Schema.is(Span)(input) && areInside(input), {
    identifier: "CreateLeaveRequest",
    title: "New leave request",
    description: "Some days on end, of a year at most, and which of them are part days",
    expected: `a last day that is not before the first, at most ${maxDays} days, and each part day once and among them`,
  }),
);

/** What a new request is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** The leave. */
  leaveTypeId: Schema.optionalKey(LeaveType.LeaveTypeId),
  /** The first day. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day. */
  to: Schema.optionalKey(CalendarDate.CalendarDate),
  /** Those days of it on which they are away for a part only, all of them. */
  partDays: Schema.optionalKey(PartDays),
  /** Why, or `None`. */
  note: Schema.optionalKey(LeaveRequest.fields.note),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** What saying that leave was paid takes. */
export const ConfirmInput = Schema.Struct({
  /** What it was paid by, such as a pay run. */
  source: Schema.optionalKey(EntityRef.EntityRef),
});

/** What saying that leave was paid takes. */
export type ConfirmInput = typeof ConfirmInput.Type;

/** Whose absences to find, and when. */
export const CalendarInput = Schema.Struct({
  /** The days. */
  days: Span,
  /** Only those in this department, or in one that is part of it. */
  departmentId: Schema.optionalKey(Department.DepartmentId),
});

/** Whose absences to find, and when. */
export type CalendarInput = typeof CalendarInput.Type;

/** That somebody is away. What leave it is, and why, is left out. */
export const Absence = Schema.Struct({
  /** The request. */
  requestId: LeaveRequestId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The days on which they are away, of those asked about, and for how many hours. */
  days: Schema.Array(Schema.Struct({ on: DayAway.fields.on, hours: DayAway.fields.hours })).pipe(
    PersonalData.annotate("employment"),
  ),
});

/** That somebody is away. */
export type Absence = typeof Absence.Type;

/** Which requests to find: those that meet every condition given. */
export interface LeaveRequestQuery extends Query.Query<LeaveRequest> {
  /** They are any of these employees'. */
  readonly employeeIds?: ReadonlyArray<Employee.EmployeeId>;
  /** They are of somebody who is in one of these departments now. */
  readonly departmentIds?: ReadonlyArray<Department.DepartmentId>;
}

/** Days on which one set of terms applied, and the public holidays among them. */
export interface Rostered extends Pick<EmploymentContract.Segment, "from" | "to" | "terms"> {
  /** The days of them that are a public holiday all day, where they work. */
  readonly holidays: ReadonlyArray<CalendarDate.CalendarDate>;
}

/** The days on which somebody ordinarily works, and for how many hours. */
export const workedOn = (
  rostered: ReadonlyArray<Rostered>,
): ReadonlyArray<Pick<DayAway, "on" | "hours">> =>
  Array.flatMap(rostered, ({ from, to, terms, holidays }) =>
    Array.filter(
      Array.makeBy(CalendarDate.daysBetween(from, to) + 1, (index) => {
        const on = CalendarDate.addDays(from, index);
        return { on, hours: EmploymentContract.ordinaryHoursOn(terms.hours, on) };
      }),
      ({ on, hours }) => BigDecimal.isPositive(hours) && !Array.contains(holidays, on),
    ),
  );

/** How a part of a day is rounded. */
const ROUNDING = new Rounding.RoundingPolicy({ mode: "half-even", scale: LeaveEntry.scale });

/**
 * The days that leave is taken for, and how much of it: every day that is
 * worked, or the hours given of it. It fails with a part day that is not
 * worked, or not for so long.
 *
 * @example
 * ```ts
 * import { Array, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const hours = Decimal.make("8");
 * const worked = [
 *   { on: day("2026-02-05"), hours },
 *   { on: day("2026-02-06"), hours },
 * ];
 * const friday = { on: day("2026-02-06"), hours: Decimal.make("2") };
 *
 * const away = LeaveRequest.awayOn(worked, [friday], "day");
 * console.log(
 *   Result.map(
 *     away,
 *     Array.map(({ amount }) => Decimal.format(amount, 2)),
 *   ),
 * ); // success: Some("1.00"), Some("0.25")
 * ```
 */
export const awayOn = (
  worked: ReadonlyArray<Pick<DayAway, "on" | "hours">>,
  partDays: ReadonlyArray<PartDay>,
  unit: LeaveType.Unit,
): Result.Result<ReadonlyArray<DayAway>, CalendarDate.CalendarDate> => {
  const wrong = Array.findFirst(
    partDays,
    (part) =>
      !Array.some(
        worked,
        ({ on, hours }) => on === part.on && BigDecimal.isLessThanOrEqualTo(part.hours, hours),
      ),
  );
  return Option.match(wrong, {
    onSome: ({ on }) => Result.fail(on),
    onNone: () =>
      Result.succeed(
        Array.map(worked, ({ on, hours: whole }) => {
          const hours = Option.match(
            Array.findFirst(partDays, (part) => part.on === on),
            { onNone: () => whole, onSome: (part) => part.hours },
          );
          return {
            on,
            hours,
            amount:
              unit === "hour"
                ? Rounding.round(hours, ROUNDING)
                : Option.getOrElse(Decimal.divide(hours, whole, ROUNDING), () => Decimal.zero),
          };
        }),
      ),
  });
};

/**
 * How much of a leave type is lacking for some days of it: `None` where there
 * is enough on each, and on every later day for what is recorded already.
 *
 * `balance` is that of the day before the first, and `changes` what changes
 * it from then on.
 */
export const lacking = (
  balance: BigDecimal.BigDecimal,
  changes: ReadonlyArray<Pick<LeaveEntry.LeaveEntry, "on" | "amount">>,
  days: ReadonlyArray<DayAway>,
): Option.Option<LeaveEntry.Amount> => {
  const lowest = LeaveEntry.lowestFrom(balance, [
    ...changes,
    ...Array.map(days, ({ on, amount }) => ({ on, amount: BigDecimal.negate(amount) })),
  ]);
  return BigDecimal.isNegative(lowest) ? Option.some(BigDecimal.negate(lowest)) : Option.none();
};
