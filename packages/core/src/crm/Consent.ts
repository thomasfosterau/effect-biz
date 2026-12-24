/**
 * The consent model: whether a party has agreed to be sent marketing on a
 * channel, and the evidence of it.
 *
 * There is one {@link Consent} for each party and channel, holding every
 * change with when it was made, where, and the wording agreed to. It is
 * written only through `./Consents`.
 *
 * See {@link consentIdOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

/** The kind of entity a consent is: what errors and events name. */
export const ENTITY = "Consent";

/** A way of sending somebody marketing. */
export const Channel = Schema.Literals(["email", "sms", "phone", "post"]);

/** A way of sending somebody marketing. */
export type Channel = typeof Channel.Type;

/** A consent's id: its party's id and its channel, joined by a full stop. */
export const ConsentId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f-]{36}\.(email|sms|phone|post)$/),
).pipe(Schema.brand("ConsentId"));

/** A consent's id. */
export type ConsentId = typeof ConsentId.Type;

/**
 * The id of a party's consent on a channel.
 *
 * @example
 * ```ts
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
 *
 * const partyId = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * console.log(Consent.consentIdOf(partyId, "email")); // "0190a6e4-1c2d-7abc-8def-0123456789ab.email"
 * ```
 */
export const consentIdOf = (partyId: Party.PartyId, channel: Channel): ConsentId =>
  ConsentId.make(`${partyId}.${channel}`);

/** Whether a party may be sent marketing. A party with no consent on a channel may not. */
export const Status = Schema.Literals(["granted", "withdrawn"]);

/** Whether a party may be sent marketing. */
export type Status = typeof Status.Type;

/**
 * What a grant rests on: `"express"`, when they said yes, or `"inferred"`
 * from the business's relationship with them.
 */
export const Basis = Schema.Literals(["express", "inferred"]);

/** What a grant rests on. */
export type Basis = typeof Basis.Type;

/** Where a change was made, in kebab case: `"checkout"`, `"unsubscribe-link"`. */
export const Source = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** Where a change was made. */
export type Source = typeof Source.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** One change of a party's consent. */
export class Change extends Schema.Class<Change, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Consent/Change",
)({
  /** What it became. */
  status: Status,
  /** What a grant rests on; `None` for a withdrawal. */
  basis: Schema.OptionFromNullOr(Basis),
  /** Where it was made. */
  source: Source,
  /** The version of the wording they agreed to, as the host names it. */
  wordingVersion: Schema.OptionFromNullOr(Text),
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The actor who recorded it. */
  by: Schema.String,
}) {}

/** Whether a party has agreed to marketing on a channel. */
export class Consent extends Schema.Class<Consent, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Consent/Consent",
)({
  /** Its id ({@link consentIdOf}). */
  id: ConsentId,
  /** The party. */
  partyId: Party.PartyId,
  /** The channel. */
  channel: Channel,
  /** Whether they may be sent marketing on it. */
  status: Status,
  /** What the grant rests on, while it is granted. */
  basis: Schema.OptionFromNullOr(Basis),
  /** Every change, oldest first: the evidence. */
  changes: Schema.Array(Change),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What granting consent takes. */
export const GrantInput = Schema.Struct({
  /** The channel. */
  channel: Channel,
  /** What it rests on. */
  basis: Basis,
  /** Where they agreed. */
  source: Source,
  /** The version of the wording they agreed to. */
  wordingVersion: Schema.optionalKey(Text),
});

/** What granting consent takes. */
export type GrantInput = typeof GrantInput.Type;

/** A change that was made before, somewhere else: in the system that is being replaced. */
export const PastChange = Schema.Union([
  Schema.Struct({
    /** They agreed. */
    status: Schema.Literal("granted"),
    ...Struct.omit(GrantInput.fields, ["channel"]),
    /** When. */
    at: Schema.DateTimeUtcFromString,
  }),
  Schema.Struct({
    /** They asked for no more. */
    status: Schema.Literal("withdrawn"),
    /** Where they asked. */
    source: Source,
    /** When. */
    at: Schema.DateTimeUtcFromString,
  }),
]);

/** A change that was made before, somewhere else. */
export type PastChange = typeof PastChange.Type;

/** What importing past changes takes. */
export const ImportInput = Schema.Struct({
  /** The channel. */
  channel: Channel,
  /** The changes, in any order. */
  changes: Schema.NonEmptyArray(PastChange),
});

/** What importing past changes takes. */
export type ImportInput = typeof ImportInput.Type;

/** What unsubscribing takes. */
export const UnsubscribeInput = Schema.Struct({
  /** Where they asked. */
  source: Source,
  /** The channels to stop; every one by default. */
  channels: Schema.optionalKey(Schema.NonEmptyArray(Channel)),
});

/** What unsubscribing takes. */
export type UnsubscribeInput = typeof UnsubscribeInput.Type;
