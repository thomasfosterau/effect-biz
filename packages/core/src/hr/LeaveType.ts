/**
 * The leave type model: a kind of leave that a company gives, and what taking
 * it means.
 *
 * How much of it builds up is for the rule that it names (`./LeaveRules`),
 * which a locale package or the host provides.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";

/** The kind of entity a leave type is: what errors, events and policies name. */
export const ENTITY = "LeaveType";

/** The id of a leave type. */
export const LeaveTypeId = Id.make("LeaveTypeId");

/** The id of a leave type. */
export type LeaveTypeId = typeof LeaveTypeId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What payroll and imports name a leave type by: `"annual"`. */
export const Code = Text;

/** What payroll and imports name a leave type by. */
export type Code = typeof Code.Type;

/** What the leave is counted in. */
export const Unit = Schema.Literals(["hour", "day"]);

/** What the leave is counted in. */
export type Unit = typeof Unit.Type;

/** The name of a rule that `LeaveRules` knows: `"AU.annual"`. */
export const RuleName = Text;

/** The name of a rule that `LeaveRules` knows. */
export type RuleName = typeof RuleName.Type;

/**
 * What happens when somebody takes more than there is: it is refused, or the
 * balance goes below zero. With `warn`, a leave request says by how much, for
 * whoever approves it.
 */
export const WhenShort = Schema.Literals(["refuse", "warn", "allow"]);

/** What happens when somebody takes more than there is. */
export type WhenShort = typeof WhenShort.Type;

/** A kind of leave that a company gives. */
export class LeaveType extends Schema.Class<LeaveType, { readonly brand: unique symbol }>(
  "@effect-biz/hr/LeaveType/LeaveType",
)({
  /** Its id. */
  id: LeaveTypeId,
  /** The company that gives it. */
  companyId: Tenancy.CompanyId,
  /** What payroll names it by, which never changes. No two of a company's are alike, whatever their case. */
  code: Code,
  /** What people call it. */
  name: Text,
  /** What it is counted in, which never changes. */
  unit: Unit,
  /** The rule that says how much builds up. `None` where none does by itself. */
  rule: Schema.OptionFromNullOr(RuleName),
  /** Whether somebody is paid while they are away. */
  isPaid: Schema.Boolean,
  /** Whether the time away counts as time worked, for what leave builds up. */
  countsAsService: Schema.Boolean,
  /** Whether retirement contributions are due on what is paid for it. */
  countsForRetirement: Schema.Boolean,
  /** Whether what is left is paid when the employment ends, which makes it a liability. */
  isPaidOut: Schema.Boolean,
  /** What happens when somebody takes more than there is. */
  whenShort: WhenShort,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new leave type is made of. */
export const CreateInput = Schema.Struct({
  /** What payroll names it by. */
  code: Code,
  /** What people call it. */
  name: Text,
  /** What it is counted in. */
  unit: Unit,
  /** The rule that says how much builds up, which `LeaveRules` must know. */
  rule: Schema.optionalKey(RuleName),
  /** Whether somebody is paid while they are away. */
  isPaid: Schema.Boolean,
  /** Whether the time away counts as time worked. As `isPaid` unless given. */
  countsAsService: Schema.optionalKey(Schema.Boolean),
  /** Whether retirement contributions are due on it. As `isPaid` unless given. */
  countsForRetirement: Schema.optionalKey(Schema.Boolean),
  /** Whether what is left is paid when the employment ends. It isn't unless given. */
  isPaidOut: Schema.optionalKey(Schema.Boolean),
  /** What happens when somebody takes more than there is. It is refused unless given. */
  whenShort: Schema.optionalKey(WhenShort),
});

/** What a new leave type is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a leave type; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Text),
  /** The rule, or `None`. Days that are accrued again go by the new one. */
  rule: Schema.optionalKey(LeaveType.fields.rule),
  /** Whether somebody is paid while they are away. */
  isPaid: Schema.optionalKey(Schema.Boolean),
  /** Whether the time away counts as time worked. */
  countsAsService: Schema.optionalKey(Schema.Boolean),
  /** Whether retirement contributions are due on it. */
  countsForRetirement: Schema.optionalKey(Schema.Boolean),
  /** Whether what is left is paid when the employment ends. */
  isPaidOut: Schema.optionalKey(Schema.Boolean),
  /** What happens when somebody takes more than there is. */
  whenShort: Schema.optionalKey(WhenShort),
});

/** What to change of a leave type. */
export type UpdateInput = typeof UpdateInput.Type;
