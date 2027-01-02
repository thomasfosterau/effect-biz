/**
 * The checklist template model: what a company has done for everybody who
 * starts, or leaves, or for those of a department or a position.
 *
 * A template says nothing about any one person. What is started from it for
 * an employee is a `Checklist`, which later changes to the template leave as
 * it is.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Department from "./Department.js";
import * as Position from "./Position.js";

/** The kind of entity a template is: what errors, events and policies name. */
export const ENTITY = "ChecklistTemplate";

/** The id of a template. */
export const ChecklistTemplateId = Id.make("ChecklistTemplateId");

/** The id of a template. */
export type ChecklistTemplateId = typeof ChecklistTemplateId.Type;

/** Whether a checklist is for somebody who starts or for somebody who leaves. */
export const Kind = Schema.Literals(["onboarding", "offboarding"]);

/** Whether a checklist is for somebody who starts or for somebody who leaves. */
export type Kind = typeof Kind.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** A number of days, of which ten years is the most. */
const DueAfter = Schema.Int.check(Schema.isBetween({ minimum: -3660, maximum: 3660 }));

/** Something to be done for somebody who starts or leaves. */
export const Task = Schema.Struct({
  /** What is to be done: `"Order a laptop"`. */
  title: Text,
  /** Who does it, by a name that the host gives to a part: `"hr"`, `"manager"`, `"it"`, `"employee"`. */
  role: Text,
  /**
   * When it is due: so many days after the first day of somebody who starts,
   * or the last day of somebody who leaves. Less than 0 is before that day.
   */
  dueAfter: DueAfter,
  /** The documents that must be in before it is done, by what the company calls them. */
  documents: Schema.Array(Text),
});

/** Something to be done for somebody who starts or leaves. */
export type Task = typeof Task.Type;

/** What a company has done for everybody who starts or leaves, or for some of them. */
export class ChecklistTemplate extends Schema.Class<
  ChecklistTemplate,
  { readonly brand: unique symbol }
>("@effect-biz/hr/ChecklistTemplate/ChecklistTemplate")({
  /** Its id. */
  id: ChecklistTemplateId,
  /** The company it is for. */
  companyId: Tenancy.CompanyId,
  /** Whether it is for those who start or those who leave. This never changes. */
  kind: Kind,
  /** What people call it. */
  name: Text,
  /** Only for who is in this department, or in any part of it. */
  departmentId: Schema.OptionFromNullOr(Department.DepartmentId),
  /** Only for who holds this position. */
  positionId: Schema.OptionFromNullOr(Position.PositionId),
  /** What is to be done. */
  tasks: Schema.NonEmptyArray(Task),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new template is made of. */
export const CreateInput = Schema.Struct({
  /** Whether it is for those who start or those who leave. */
  kind: Kind,
  /** What people call it. */
  name: Text,
  /** Only for who is in this department, or in any part of it. */
  departmentId: Schema.optionalKey(Department.DepartmentId),
  /** Only for who holds this position. */
  positionId: Schema.optionalKey(Position.PositionId),
  /** What is to be done. */
  tasks: Schema.NonEmptyArray(Task),
});

/** What a new template is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a template; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Text),
  /** The department it is for, or `None` for any. */
  departmentId: Schema.optionalKey(ChecklistTemplate.fields.departmentId),
  /** The position it is for, or `None` for any. */
  positionId: Schema.optionalKey(ChecklistTemplate.fields.positionId),
  /** All that is to be done, in place of what was. */
  tasks: Schema.optionalKey(Schema.NonEmptyArray(Task)),
});

/** What to change of a template. */
export type UpdateInput = typeof UpdateInput.Type;

/** Where somebody is in a company. */
export interface Place {
  /** The department they work in, and each that it is part of. */
  readonly departmentIds: ReadonlyArray<Department.DepartmentId>;
  /** The position they hold. */
  readonly positionId: Option.Option<Position.PositionId>;
}

/**
 * Whether a template is for somebody who is in some place. One that names a
 * department and a position is for who is in both.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
 *
 * const everybody = { departmentId: Option.none(), positionId: Option.none() };
 * const place = { departmentIds: [], positionId: Option.none() };
 *
 * console.log(ChecklistTemplate.isFor(everybody, place)); // true
 * ```
 */
export const isFor = (
  template: Pick<ChecklistTemplate, "departmentId" | "positionId">,
  { departmentIds, positionId }: Place,
): boolean =>
  Option.match(template.departmentId, {
    onNone: () => true,
    onSome: (id) => Array.contains(departmentIds, id),
  }) &&
  Option.match(template.positionId, {
    onNone: () => true,
    onSome: (id) => Option.contains(positionId, id),
  });
