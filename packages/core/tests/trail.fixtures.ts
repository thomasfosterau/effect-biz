import type * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Arr from "effect/Array";

/** The events a module records, from the list it gives the audit trail. */
export const eventsOf = ({
  auditTrail,
}: {
  readonly auditTrail: ReadonlyArray<AuditTrail.Tracked>;
}) => Arr.map(auditTrail, ({ event }) => event);
