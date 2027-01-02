/**
 * The events recorded of shifts, each at version 1. A payload carries ids and
 * amounts, never what anybody wrote.
 *
 * See {@link Closed} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as CashMovement from "./CashMovement.js";
import * as Shift from "./Shift.js";

const facts = ["companyId", "storeId", "registerId", "number", "currency"] as const;

/** What every event says: which shift, and where it is. */
export const Payload = Schema.Struct({
  /** The shift. */
  shiftId: Shift.ShiftId,
  ...Struct.pick(Shift.Shift.fields, facts),
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a shift. */
export const payloadOf = (shift: Shift.Shift): Payload => ({
  shiftId: shift.id,
  ...Struct.pick(shift, facts),
});

/** A shift began, with a float in the drawer. */
export const Opened = DomainEvent.make(
  "pos.shift.opened",
  Schema.Struct({ ...Payload.fields, float: Money.Money }),
);

/** Cash went in or out of a drawer other than by a sale or a refund. */
export const CashMoved = DomainEvent.make(
  "pos.shift.cash-moved",
  Schema.Struct({
    ...Payload.fields,
    cashMovementId: CashMovement.CashMovementId,
    kind: CashMovement.Direction,
    /** How much: above zero, whichever way it went. */
    amount: Money.Money,
  }),
);

/** A drawer was opened, and no cash moved. */
export const DrawerOpened = DomainEvent.make(
  "pos.shift.drawer-opened",
  Schema.Struct({ ...Payload.fields, cashMovementId: CashMovement.CashMovementId }),
);

/**
 * A shift is over, with all that its closing report adds up: its float, and
 * what was taken, moved, expected and counted.
 *
 * @example
 * ```ts
 * import * as ShiftEvent from "@thomasfosterau/effect-biz/pos/ShiftEvent";
 *
 * console.log(ShiftEvent.Closed.type); // "pos.shift.closed"
 * ```
 */
export const Closed = DomainEvent.make(
  "pos.shift.closed",
  Schema.Struct({
    ...Payload.fields,
    float: Money.Money,
    totals: Shift.Totals,
    counted: Money.Money,
    expected: Money.Money,
    /** What was counted less what was expected. */
    variance: Money.Money,
  }),
);

/** Every event of shifts, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Opened,
  CashMoved,
  DrawerOpened,
  Closed,
]);
