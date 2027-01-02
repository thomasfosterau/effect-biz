/**
 * The department model: one of the parts a company is organised in, each of
 * which may be part of another.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";

/** The kind of entity a department is: what errors, events and policies name. */
export const ENTITY = "Department";

/** The id of a department. */
export const DepartmentId = Id.make("DepartmentId");

/** The id of a department. */
export type DepartmentId = typeof DepartmentId.Type;

/** What documents and approval policies name a department by: `"sales"`. */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty());

/** What documents and approval policies name a department by. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** An `Employee.EmployeeId`, whose module imports this one. */
const HeadId = Id.make("EmployeeId");

/** A department of a company. */
export class Department extends Schema.Class<Department, { readonly brand: unique symbol }>(
  "@effect-biz/hr/Department/Department",
)({
  /** Its id. */
  id: DepartmentId,
  /** The company it is part of. */
  companyId: Tenancy.CompanyId,
  /** What documents name it by, which never changes. No two of a company's are alike, whatever their case. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** The department it is part of. */
  parentId: Schema.OptionFromNullOr(DepartmentId),
  /** Who heads it. */
  headId: Schema.OptionFromNullOr(HeadId),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new department is made of. */
export const CreateInput = Schema.Struct({
  /** What documents name it by. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** The department it is part of. */
  parentId: Schema.optionalKey(DepartmentId),
  /** Who heads it. */
  headId: Schema.optionalKey(HeadId),
});

/** What a new department is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a department; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** The department it is part of, or `None`. */
  parentId: Schema.optionalKey(Department.fields.parentId),
  /** Who heads it, or `None`. */
  headId: Schema.optionalKey(Department.fields.headId),
});

/** What to change of a department. */
export type UpdateInput = typeof UpdateInput.Type;
