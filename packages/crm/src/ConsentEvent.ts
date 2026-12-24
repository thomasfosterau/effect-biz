/**
 * The event a consent's commands record, at version 1.
 *
 * See {@link Changed} for an example.
 *
 * @module
 */

import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Schema from "effect/Schema";
import * as Consent from "./Consent.js";

/**
 * A party's consent on a channel changed, or was first recorded. A subscriber
 * that keeps a mailing list elsewhere adds or removes the party by `status`.
 *
 * @example
 * ```ts
 * import * as ConsentEvent from "@thomasfosterau/effect-biz-crm/ConsentEvent";
 *
 * console.log(ConsentEvent.Changed.type, ConsentEvent.Changed.version); // "crm.consent.changed" 1
 * ```
 */
export const Changed = DomainEvent.make(
  "crm.consent.changed",
  Schema.Struct({
    partyId: Party.PartyId,
    channel: Consent.Channel,
    status: Consent.Status,
    basis: Schema.OptionFromNullOr(Consent.Basis),
    source: Consent.Source,
  }),
);
