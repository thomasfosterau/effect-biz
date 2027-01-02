/**
 * The event recorded of how long a company's gift cards and store credit
 * last, at version 1.
 *
 * See {@link Configured} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as ExpirySettings from "./ExpirySettings.js";

const facts = ["companyId", "giftCardMonths", "storeCreditMonths"] as const;

/** What the event says: the company, and how long each lasts from now on. */
export const Payload = Schema.Struct({
  settingsId: ExpirySettings.ExpirySettingsId,
  ...Struct.pick(ExpirySettings.ExpirySettings.fields, facts),
});

/** What the event says. */
export type Payload = typeof Payload.Type;

/** What the event says of a company's settings. */
export const payloadOf = (settings: ExpirySettings.ExpirySettings): Payload => ({
  settingsId: settings.id,
  ...Struct.pick(settings, facts),
});

/**
 * A company changed how long they last.
 *
 * @example
 * ```ts
 * import * as ExpirySettingsEvent from "@thomasfosterau/effect-biz/pos/ExpirySettingsEvent";
 *
 * console.log(ExpirySettingsEvent.Configured.type); // "pos.stored-value-expiry.configured"
 * ```
 */
export const Configured = DomainEvent.make("pos.stored-value-expiry.configured", Payload);

/** The event of these settings, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
