/**
 * A register: a till of a store, with one cash drawer. Somebody works a shift
 * (`./Shift`) on it at a time.
 *
 * See {@link Register} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Store from "./Store.js";

/** The kind of entity a register is: what errors, events and policies name. */
export const ENTITY = "Register";

/** A register's id. */
export const RegisterId = Id.make("RegisterId");

/** A register's id. */
export type RegisterId = typeof RegisterId.Type;

/** A shift's id. */
export const ShiftId = Id.make("ShiftId");

/** A shift's id. */
export type ShiftId = typeof ShiftId.Type;

/**
 * A till of a store.
 *
 * @example
 * ```ts
 * import * as Register from "@thomasfosterau/effect-biz/pos/Register";
 *
 * console.log(Register.Register.fields.code === Register.CreateInput.fields.code); // true
 * ```
 */
export class Register extends Schema.Class<Register, { readonly brand: unique symbol }>(
  "@effect-biz/pos/Register/Register",
)({
  /** Its id. */
  id: RegisterId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** The store it is in, which never changes. */
  storeId: Store.StoreId,
  /** Its short name, unique in its store. */
  code: Store.Code,
  /** What it is called. */
  name: Store.Name,
  /** The shift that is open on it, which takes its sales. */
  shiftId: Schema.OptionFromNullOr(ShiftId),
  /** How many shifts were opened on it, which is the number of the last. */
  shifts: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Who changed it, when, and its version. Opening and closing a shift changes it. */
  audit: Audit.AuditFields,
}) {}

/** What a new register is made of. */
export const CreateInput = Schema.Struct({
  /** The store it is in. */
  storeId: Store.StoreId,
  /** Its short name. */
  code: Store.Code,
  /** What it is called. */
  name: Store.Name,
});

/** What a new register is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a register; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Its short name. */
  code: Schema.optionalKey(Store.Code),
  /** What it is called. */
  name: Schema.optionalKey(Store.Name),
});

/** What to change of a register. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which registers to find: those that meet every condition given. */
export type RegisterQuery = Query.Query<Register>;
