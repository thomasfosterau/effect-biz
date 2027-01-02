/**
 * The delegation model: who answers for an approver who is away.
 *
 * A {@link Delegation} gives nothing away: its approver may still answer. It
 * is written only through `./Delegations`, and read when somebody answers.
 *
 * See {@link isActive} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Account from "./Account.js";

/** The kind of entity a delegation is: what errors and events name. */
export const ENTITY = "ApprovalDelegation";

/** A delegation's id. */
export const DelegationId = Id.make("ApprovalDelegationId");

/** A delegation's id. */
export type DelegationId = typeof DelegationId.Type;

/** Somebody who may answer for an approver, for a time. */
export class Delegation extends Schema.Class<Delegation, { readonly brand: unique symbol }>(
  "@effect-biz/workflow/Delegation/Delegation",
)({
  /** Its id. */
  id: DelegationId,
  /** The approver. */
  from: Account.Account,
  /** Who may answer for them. */
  to: Account.Account,
  /** When it begins. */
  startsAt: Schema.DateTimeUtcFromString,
  /** When it is over; `None` while nobody has said. */
  endsAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What delegating takes. */
export const CreateInput = Schema.Struct({
  /** The approver: whoever calls by default. */
  from: Schema.optionalKey(Account.Account),
  /** Who may answer for them. */
  to: Account.Account,
  /** When it begins: now by default. */
  startsAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** When it is over: when somebody ends it by default. */
  endsAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
});

/** What delegating takes. */
export type CreateInput = typeof CreateInput.Type;

/**
 * Whether a delegation holds at a time: from its start, until its end.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
 *
 * const at = (day: string) => DateTime.makeUnsafe(`2026-03-${day}T00:00:00Z`);
 * const leave = { startsAt: at("01"), endsAt: Option.some(at("08")) };
 * console.log(Delegation.isActive(leave, at("07")), Delegation.isActive(leave, at("08"))); // true false
 * ```
 */
export const isActive = (
  { startsAt, endsAt }: Pick<Delegation, "startsAt" | "endsAt">,
  at: DateTime.Utc,
): boolean =>
  DateTime.isLessThanOrEqualTo(startsAt, at) &&
  Option.match(endsAt, { onNone: () => true, onSome: DateTime.isGreaterThan(at) });

/** A query over delegations: core's `Query` (`sort` by `startsAt`), and conditions of its own. All must hold. */
export interface DelegationQuery extends Query.Query<Delegation> {
  /** Delegations of this approver's. */
  readonly from?: Account.Account;
  /** Delegations to this account. */
  readonly to?: Account.Account;
  /** Delegations that hold at this time ({@link isActive}). */
  readonly activeAt?: DateTime.Utc;
}
