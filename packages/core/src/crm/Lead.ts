/**
 * The lead model: somebody who may become a customer, before they are a party.
 *
 * A {@link Lead} is written only through `./Leads`; this module is its
 * schemas and the inputs those commands take.
 *
 * See {@link isOpenTo} for an example.
 *
 * @module
 */

import type * as Query from "../Query.js";
import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Consent from "./Consent.js";

/** The kind of entity a lead is: what errors, events, extensions and policies name. */
export const ENTITY = "Lead";

/** The id of a lead. */
export const LeadId = Id.make("LeadId");

/** A lead's id. */
export type LeadId = typeof LeadId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

const PersonName = Text.pipe(PersonalData.annotate("identity"));

/** A word or words in kebab case, for a list the host can add to. */
const Code = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** Text the party module accepts as a contact mechanism of this kind, so that conversion can make it one. */
const contactValue = (kind: Party.ContactKind, expected: string) =>
  Text.check(
    Schema.makeFilter((value: string) => Party.isContactValue(kind, value) || `Not ${expected}`, {
      identifier: `Lead_${kind}`,
      title: kind,
      description: expected,
      expected,
    }),
  ).pipe(PersonalData.annotate("contact"));

/** An email address, as it was given. */
export const Email = contactValue("email", "an email address");

/** A phone number, as it was given. */
export const Phone = contactValue("phone", "a phone number");

/**
 * How far a lead has got. It is open while `"new"`, `"contacted"` or
 * `"qualified"`; `"converted"` is final.
 */
export const Status = Schema.Literals([
  "new",
  "contacted",
  "qualified",
  "disqualified",
  "converted",
]);

/** How far a lead has got. */
export type Status = typeof Status.Type;

/** A status a lead is worked in. */
export const OpenStatus = Schema.Literals(["new", "contacted", "qualified"]);

/** A status a lead is worked in. */
export type OpenStatus = typeof OpenStatus.Type;

/** Where a lead came from, in kebab case: `"web-form"`, `"referral"`, `"event"`, `"import"`, or a host's own. */
export const Source = Code;

/** Where a lead came from. */
export type Source = typeof Source.Type;

/** Why a lead was given up, in kebab case: `"no-budget"`, `"not-a-fit"`, `"duplicate"`, `"spam"`, or a host's own. */
export const DisqualifiedReason = Code;

/** Why a lead was given up. */
export type DisqualifiedReason = typeof DisqualifiedReason.Type;

/** How promising a lead is, from 0 to 100: what `./LeadScoring` makes of it. */
export const Score = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

/** How promising a lead is. */
export type Score = typeof Score.Type;

/** Somebody's name, as they gave it. */
export class Name extends Schema.Class<Name, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Lead/Name",
)({
  /** The given name, or the only name. */
  givenName: PersonName,
  /** The family name, when they gave one. */
  familyName: Schema.OptionFromNullOr(PersonName).pipe(PersonalData.annotate("identity")),
}) {}

/** Who a lead is and how to reach them. At least one of the four is there. */
const contact = {
  /** The person. */
  person: Schema.OptionFromNullOr(Name),
  /** The organisation they are from, by name. */
  organisationName: Schema.OptionFromNullOr(Text),
  /** Their email address. Nobody has checked that it is theirs. */
  email: Schema.OptionFromNullOr(Email).pipe(PersonalData.annotate("contact")),
  /** Their phone number. */
  phone: Schema.OptionFromNullOr(Phone).pipe(PersonalData.annotate("contact")),
};

/** Marketing somebody agreed to when they got in touch. */
export const Marketing = Schema.Struct({
  /** The channels they ticked. */
  channels: Schema.NonEmptyArray(Consent.Channel),
  /** The version of the wording they agreed to, as the host names it. */
  wordingVersion: Text,
  /** Where they agreed, as a consent names it. */
  source: Consent.Source,
});

/** Marketing somebody agreed to when they got in touch. */
export type Marketing = typeof Marketing.Type;

/** One time somebody got in touch: what they gave then, which the lead itself may since differ from. */
export class Enquiry extends Schema.Class<Enquiry, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Lead/Enquiry",
)({
  ...contact,
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** Where it came from. */
  source: Source,
  /** What they wrote. */
  message: Schema.OptionFromNullOr(Text).pipe(PersonalData.annotate("contact")),
  /** The marketing they agreed to: their consent, once the lead is converted. */
  marketing: Schema.OptionFromOptionalKey(Marketing),
}) {}

/** The most enquiries a lead keeps; the oldest go first, but for the last to agree to marketing on a channel. */
export const MAX_ENQUIRIES = 50;

/** What a lead became. */
export class Conversion extends Schema.Class<Conversion, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Lead/Conversion",
)({
  /** The party to do business with: the organisation, or the person when there is none. */
  partyId: Party.PartyId,
  /** The person to talk to at the organisation. */
  contactId: Schema.OptionFromNullOr(Party.PartyId),
  /** When. */
  at: Schema.DateTimeUtcFromString,
}) {}

/** Somebody who may become a customer. */
export class Lead extends Schema.Class<Lead, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Lead/Lead",
)({
  /** The lead's id. */
  id: LeadId,
  /** The company they may become a customer of. */
  companyId: Tenancy.CompanyId,
  ...contact,
  /** Where they first came from. */
  source: Source,
  /** The staff account that follows them up. */
  owner: Schema.OptionFromNullOr(Party.Account),
  /** How far it has got. */
  status: Status,
  /** Why it was given up, while it is `"disqualified"`. */
  disqualifiedReason: Schema.OptionFromNullOr(DisqualifiedReason),
  /** How promising it is. */
  score: Score,
  /** Each time they got in touch, oldest first: the latest {@link MAX_ENQUIRIES}. */
  enquiries: Schema.Array(Enquiry),
  /** When they last got in touch, or were entered. */
  lastEnquiryAt: Schema.DateTimeUtcFromString,
  /** What it became, once it is `"converted"`. */
  conversion: Schema.OptionFromNullOr(Conversion),
  /** The host's own fields (`Extension`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Somebody's name, to give a lead. */
const NameInput = Schema.Struct({
  /** The given name, or the only name. */
  givenName: PersonName,
  /** The family name. */
  familyName: Schema.optionalKey(PersonName),
});

const contactInput = {
  /** The person. */
  person: Schema.optionalKey(NameInput),
  /** The organisation they are from. */
  organisationName: Schema.optionalKey(Text),
  /** Their email address. */
  email: Schema.optionalKey(Email),
  /** Their phone number. */
  phone: Schema.optionalKey(Phone),
};

const isIdentified = Schema.makeFilter(
  (input: {
    readonly person?: unknown;
    readonly organisationName?: unknown;
    readonly email?: unknown;
    readonly phone?: unknown;
  }) =>
    input.person !== undefined ||
    input.organisationName !== undefined ||
    input.email !== undefined ||
    input.phone !== undefined ||
    "Must have a person, an organisation, an email address or a phone number",
  {
    identifier: "IdentifiedLead",
    title: "Identified lead",
    description: "Has a person, an organisation, an email address or a phone number",
    expected: "a person, an organisation, an email address or a phone number",
  },
);

const captured = {
  ...contactInput,
  /** Where it came from. */
  source: Source,
  /** What they wrote. */
  message: Schema.optionalKey(Text.pipe(PersonalData.annotate("contact"))),
  /** The marketing they agreed to: only what they ticked themselves. */
  marketing: Schema.optionalKey(Marketing),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
};

/** What entering a lead takes: something to know them by, and where they came from. */
export const CreateInput = Schema.Struct({
  ...captured,
  /** The staff account to follow them up. */
  owner: Schema.optionalKey(Party.Account),
}).check(isIdentified);

/** What entering a lead takes. */
export type CreateInput = typeof CreateInput.Type;

/** What a host's web form gives. */
export const CaptureInput = Schema.Struct(captured).check(isIdentified);

/** What a host's web form gives. */
export type CaptureInput = typeof CaptureInput.Type;

/** The fields to change on a lead; one left out stays as it is, and `None` removes one. */
export const UpdateInput = Schema.Struct({
  /** The person. */
  person: Schema.optionalKey(Lead.fields.person),
  /** The organisation they are from. */
  organisationName: Schema.optionalKey(Lead.fields.organisationName),
  /** Their email address. */
  email: Schema.optionalKey(Lead.fields.email),
  /** Their phone number. */
  phone: Schema.optionalKey(Lead.fields.phone),
  /** Where they first came from. */
  source: Schema.optionalKey(Source),
  /** The extensions to set; the other namespaces stay. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The extension namespaces to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** The fields to change on a lead. */
export type UpdateInput = typeof UpdateInput.Type;

/** A stored party, or `"new"` to create one even when the lead's may be stored already. */
const Target = Schema.Union([Party.PartyId, Schema.Literal("new")]);

/**
 * What a lead converts to. A side left out is chosen: the likeliest stored
 * party when it is likely enough, else a new one.
 */
export const ConvertInput = Schema.Struct({
  /** The organisation. */
  organisation: Schema.optionalKey(Target),
  /** The person. */
  contact: Schema.optionalKey(Target),
});

/** What a lead converts to. */
export type ConvertInput = typeof ConvertInput.Type;

/** The open statuses staff may set from each. A lead given up starts again as new. */
const transitions: Readonly<Record<Status, ReadonlyArray<OpenStatus>>> = {
  new: ["contacted", "qualified"],
  contacted: ["qualified"],
  qualified: ["contacted"],
  disqualified: ["new"],
  converted: [],
};

/**
 * Whether a lead's status may be set to another. Giving one up and converting
 * it are commands of their own, from any open status.
 *
 * @example
 * ```ts
 * import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
 *
 * console.log(Lead.isOpenTo("new", "qualified")); // true
 * console.log(Lead.isOpenTo("converted", "contacted")); // false
 * ```
 */
export const isOpenTo = (from: Status, to: OpenStatus): boolean => transitions[from].includes(to);

/** Whether a lead is still being worked: neither converted nor given up. */
export const isOpen: (lead: { readonly status: Status }) => boolean = ({ status }) =>
  Schema.is(OpenStatus)(status);

/**
 * A query over leads: core's `Query` (`eq: { status }`, `sort` by `score`),
 * whose `search` matches the names of the person and the organisation, and
 * conditions of its own. All must hold.
 */
export interface LeadQuery extends Query.Query<Lead> {
  /** Leads with this email address, in any case. */
  readonly email?: string;
  /** Leads with this phone number, compared by `PartyRepository.phoneKey`. */
  readonly phone?: string;
  /** Leads this staff account follows up. */
  readonly owner?: Party.Account;
  /** Leads that became this party, as the customer or as the contact. */
  readonly party?: Party.PartyId;
  /** Only leads still being worked, or only those that are not. */
  readonly isOpen?: boolean;
}
