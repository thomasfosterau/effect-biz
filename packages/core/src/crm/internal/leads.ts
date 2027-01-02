import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Extension from "../../Extension.js";
import * as Party from "../../party/Party.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Lead from "../Lead.js";
import * as LeadEvent from "../LeadEvent.js";

/** A lead as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Lead.ENTITY, Lead.Lead, {
  events: [
    LeadEvent.Enquired,
    LeadEvent.Updated,
    LeadEvent.Assigned,
    LeadEvent.StatusChanged,
    LeadEvent.Disqualified,
    LeadEvent.Converted,
    LeadEvent.Repointed,
  ],
});

/** The fields a lead's owner edits. */
const editable = ["person", "organisationName", "email", "phone", "source", "extensions"] as const;

type Editable = Pick<Lead.Lead, (typeof editable)[number]>;

const EditableFields = Schema.toType(Schema.Struct(Struct.pick(Lead.Lead.fields, editable)));

/** Adds an enquiry, with the lead's fields as {@link enquired} settles them and their score. */
export class Enquire extends Schema.TaggedClass<Enquire, { readonly brand: unique symbol }>()(
  "Enquire",
  {
    fields: EditableFields,
    enquiries: Schema.Array(Schema.toType(Lead.Enquiry)),
    at: Schema.DateTimeUtc,
    source: Lead.Source,
    score: Lead.Score,
  },
) {}

/** Sets the lead's fields as {@link updated} settles them, and their score. */
export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateLead",
  {
    fields: EditableFields,
    score: Lead.Score,
    /** The extensions of the input its event may carry. */
    publishable: Extension.Extensions,
  },
) {}

export class Assign extends Schema.TaggedClass<Assign, { readonly brand: unique symbol }>()(
  "AssignLead",
  { owner: Schema.Option(Party.Account) },
) {}

export class SetStatus extends Schema.TaggedClass<SetStatus, { readonly brand: unique symbol }>()(
  "SetLeadStatus",
  { status: Lead.OpenStatus },
) {}

export class Disqualify extends Schema.TaggedClass<Disqualify, { readonly brand: unique symbol }>()(
  "Disqualify",
  { reason: Lead.DisqualifiedReason },
) {}

export class Convert extends Schema.TaggedClass<Convert, { readonly brand: unique symbol }>()(
  "Convert",
  {
    conversion: Schema.toType(Lead.Conversion),
    createdIds: Schema.Array(Party.PartyId),
  },
) {}

/** Names the survivor wherever the lead's conversion names one of the parties merged into it. */
export class Repoint extends Schema.TaggedClass<Repoint, { readonly brand: unique symbol }>()(
  "RepointLead",
  { mergedIds: Schema.Array(Party.PartyId), survivorId: Party.PartyId },
) {}

/** Any of a lead's own commands. */
export type Command = Enquire | Update | Assign | SetStatus | Disqualify | Convert | Repoint;

/** What a lead's own fields become when somebody already known gives them again: the gaps are filled. */
export const enquired = (lead: Editable, given: Editable): Editable => ({
  person: Option.orElse(lead.person, () => given.person),
  organisationName: Option.orElse(lead.organisationName, () => given.organisationName),
  email: Option.orElse(lead.email, () => given.email),
  phone: Option.orElse(lead.phone, () => given.phone),
  source: lead.source,
  extensions: { ...given.extensions, ...lead.extensions },
});

/** The channels an enquiry agreed to marketing on. */
const channelsOf = ({ marketing }: Lead.Enquiry) =>
  Option.match(marketing, { onNone: () => [], onSome: ({ channels }) => channels });

/** The enquiries a lead keeps: the latest, and the last to agree to marketing on each channel. */
export const kept = (enquiries: ReadonlyArray<Lead.Enquiry>): ReadonlyArray<Lead.Enquiry> => {
  const [agreeing, spare] = Array.partition(enquiries, (enquiry, index) => {
    const later = HashSet.fromIterable(Array.flatMap(Array.drop(enquiries, index + 1), channelsOf));
    return Array.some(channelsOf(enquiry), (channel) => !HashSet.has(later, channel))
      ? Result.succeed(enquiry)
      : Result.fail(enquiry);
  });
  const latest = Array.takeRight(spare, Lead.MAX_ENQUIRIES - agreeing.length);
  return Array.filter(enquiries, (each) => agreeing.includes(each) || latest.includes(each));
};

/** What an update makes of a lead's own fields. */
export const updated = (lead: Editable, input: Lead.UpdateInput): Editable => ({
  person: input.person ?? lead.person,
  organisationName: input.organisationName ?? lead.organisationName,
  email: input.email ?? lead.email,
  phone: input.phone ?? lead.phone,
  source: input.source ?? lead.source,
  extensions: {
    ...Struct.omit(lead.extensions, input.removeExtensions ?? []),
    ...input.extensions,
  },
});

/** Whether there is anything to know a lead by. */
const isIdentified = ({ person, organisationName, email, phone }: Editable): boolean =>
  Option.isSome(person) ||
  Option.isSome(organisationName) ||
  Option.isSome(email) ||
  Option.isSome(phone);

/** A refusal of a command at the status the lead is at. */
const refused = (id: string, from: Lead.Status, command: string) =>
  Effect.fail(new BizError.InvalidTransition({ entity: Lead.ENTITY, id, from, command }));

/** A lead's aggregate, deciding every command of `./Leads`. */
export const aggregate = entity.aggregate
  .handles(Enquire, (lead, { fields, enquiries, at, source, score }, { id }) =>
    Lead.isOpen(lead.fields)
      ? Effect.succeed(
          Decision.accept(Type.patch(lead, { ...fields, enquiries, lastEnquiryAt: at, score }), [
            LeadEvent.Enquired.happened({ leadId: id, source, score }),
          ]),
        )
      : refused(id, lead.fields.status, "capture"),
  )
  .handles(Update, (lead, { fields, score, publishable }, { id }) =>
    Effect.gen(function* () {
      const current = lead.fields;
      if (current.status === "converted") return yield* refused(id, current.status, "update");
      if (!isIdentified(fields)) {
        return yield* new BizError.BusinessRuleViolation({
          code: "crm.lead-unidentified",
          reason: "A lead has a person, an organisation, an email address or a phone number",
        });
      }

      const next = { ...Struct.pick(fields, editable), score };
      const changed = Array.filter(
        Struct.keys(next),
        (field) => !Equal.equals(next[field], current[field]),
      );
      return Array.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(Type.patch(lead, next), [
            LeadEvent.Updated.happened({ leadId: id, changed, score, extensions: publishable }),
          ])
        : Decision.unchanged;
    }),
  )
  .handles(Assign, (lead, { owner }, { id }) =>
    Effect.succeed(
      Equal.equals(lead.fields.owner, owner)
        ? Decision.unchanged
        : Decision.accept(Type.patch(lead, { owner }), [
            LeadEvent.Assigned.happened({ leadId: id, owner }),
          ]),
    ),
  )
  .handles(SetStatus, (lead, { status: to }, { id }) => {
    const { status: from } = lead.fields;
    if (from === to) return Effect.succeed(Decision.unchanged);
    return Lead.isOpenTo(from, to)
      ? Effect.succeed(
          Decision.accept(Type.patch(lead, { status: to, disqualifiedReason: Option.none() }), [
            LeadEvent.StatusChanged.happened({ leadId: id, from, to }),
          ]),
        )
      : refused(id, from, "setStatus");
  })
  .handles(Disqualify, (lead, { reason }, { id }) =>
    Lead.isOpen(lead.fields)
      ? Effect.succeed(
          Decision.accept(
            Type.patch(lead, { status: "disqualified", disqualifiedReason: Option.some(reason) }),
            [LeadEvent.Disqualified.happened({ leadId: id, reason })],
          ),
        )
      : refused(id, lead.fields.status, "disqualify"),
  )
  .handles(Convert, (lead, { conversion, createdIds }, { id }) =>
    Lead.isOpen(lead.fields)
      ? Effect.succeed(
          Decision.accept(
            Type.patch(lead, { status: "converted", conversion: Option.some(conversion) }),
            [
              LeadEvent.Converted.happened({
                leadId: id,
                companyId: lead.fields.companyId,
                partyId: conversion.partyId,
                contactId: conversion.contactId,
                createdIds,
              }),
            ],
          ),
        )
      : refused(id, lead.fields.status, "convert"),
  )
  .handles(Repoint, (lead, { mergedIds, survivorId }, { id }) => {
    const settle = (partyId: Party.PartyId) => (mergedIds.includes(partyId) ? survivorId : partyId);
    const { conversion } = lead.fields;
    const next = Option.map(
      conversion,
      ({ partyId, contactId, at }) =>
        new Lead.Conversion({
          partyId: settle(partyId),
          contactId: Option.map(contactId, settle),
          at,
        }),
    );
    return Effect.succeed(
      Option.match(
        Option.filter(next, (each) => !Option.contains(conversion, each)),
        {
          onNone: () => Decision.unchanged,
          onSome: ({ partyId, contactId }) =>
            Decision.accept(Type.patch(lead, { conversion: next }), [
              LeadEvent.Repointed.happened({ leadId: id, partyId, contactId }),
            ]),
        },
      ),
    );
  });

/** What two email addresses are compared by. */
export const emailKey = (email: string): string => email.trim().toLowerCase();

/** What `search` looks in: a lead's names, in lower case. */
export const searchText = ({ person, organisationName }: Lead.Lead): string =>
  [
    ...Array.flatMap(Option.toArray(person), ({ givenName, familyName }) => [
      [givenName, ...Option.toArray(familyName)].join(" "),
    ]),
    ...Option.toArray(organisationName),
  ]
    .join("\n")
    .toLowerCase();
