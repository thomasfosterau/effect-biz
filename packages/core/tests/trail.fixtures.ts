import type * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Array from "effect/Array";

/** The events a module records, from the list it gives the audit trail. */
export const eventsOf = ({
  auditTrail,
}: {
  readonly auditTrail: ReadonlyArray<AuditTrail.Tracked>;
}) => Array.map(auditTrail, ({ event }) => event);
