/**
 * The segment model: a named set of parties, for a mailing or a call list.
 *
 * A {@link Dynamic} segment is a saved query, so who is in it is worked out
 * each time; a {@link Static} one lists its members. Either may require
 * consent to marketing on a channel. A segment is written and evaluated
 * through `./Segments`.
 *
 * See {@link where} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Schema from "effect/Schema";
import * as Consent from "./Consent.js";
import * as Pipeline from "./Pipeline.js";

/** The kind of entity a segment is: what errors and events name. */
export const ENTITY = "Segment";

/** A segment's id. */
export const SegmentId = Id.make("SegmentId");

/** A segment's id. */
export type SegmentId = typeof SegmentId.Type;

/** The most members a static segment holds. */
export const maxMembers = 5000;

/** The most members one call adds or removes. */
export const maxMembersChanged = 500;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** A name in a JSON path: SQLite can quote no quote, backslash or control character. */
const PathName = Schema.NonEmptyString.check(Schema.isPattern(/^[^"\\\p{Cc}]+$/u));

/** A condition on one of the host's extensions of a party, as a segment stores it. Every field must hold. */
export const ExtensionCriterion = Schema.Struct({
  /** The extension's namespace: `"acme.loyalty"`. */
  namespace: PathName,
  /** Its fields, each with the encoded values it may have. */
  fields: Schema.NonEmptyArray(
    Schema.Struct({
      name: PathName,
      values: Schema.NonEmptyArray(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
    }),
  ),
});

/** A condition on one of the host's extensions of a party, as a segment stores it. */
export type ExtensionCriterion = typeof ExtensionCriterion.Type;

/** A place a party has an address in. */
export const Location = Schema.Struct({
  /** The country. */
  country: Country.CountryCode,
  /** The state or province in it, as the address has it: `"NSW"`. */
  subdivision: Schema.optionalKey(Text),
});

/** A place a party has an address in. */
export type Location = typeof Location.Type;

/** A company's groups of customers. */
export const CustomerGroups = Schema.Struct({
  /** The company whose customers they are: a party has a profile for each. */
  companyId: Tenancy.CompanyId,
  /** The groups. */
  groups: Schema.NonEmptyArray(Text),
});

/** A company's groups of customers. */
export type CustomerGroups = typeof CustomerGroups.Type;

/** Stages of a pipeline. */
export const OpportunityStages = Schema.Struct({
  /** The pipeline. */
  pipelineId: Pipeline.PipelineId,
  /** The stages. */
  stageIds: Schema.NonEmptyArray(Pipeline.StageId),
});

/** Stages of a pipeline. */
export type OpportunityStages = typeof OpportunityStages.Type;

/**
 * What the parties of a dynamic segment have in common. Every criterion
 * given must hold; one that lists values holds for any of them. With none,
 * every party is in it.
 */
export const Criteria = Schema.Struct({
  /** Organisations or people only. */
  kind: Schema.optionalKey(Schema.Literals(["Organisation", "Person"])),
  /** They play one of these roles. */
  roles: Schema.optionalKey(Schema.NonEmptyArray(Party.Role)),
  /** They have one of these tags. */
  tags: Schema.optionalKey(Schema.NonEmptyArray(Text)),
  /** They have an address, of any type, in one of these places. */
  locations: Schema.optionalKey(Schema.NonEmptyArray(Location)),
  /** They are customers of this company in one of these groups. */
  customerGroups: Schema.optionalKey(CustomerGroups),
  /** They are the buyer or the contact of an open opportunity in one of these stages. */
  opportunityStages: Schema.optionalKey(OpportunityStages),
  /** They have these values of the host's own fields: each made by {@link where}. */
  extensions: Schema.optionalKey(Schema.NonEmptyArray(ExtensionCriterion)),
});

/** What the parties of a dynamic segment have in common. */
export type Criteria = typeof Criteria.Type;

/** A segment that is a saved query. */
export class Dynamic extends Schema.TaggedClass<Dynamic, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Segment/Dynamic",
)("Dynamic", {
  /** What its parties have in common. */
  criteria: Criteria,
}) {}

/** A segment that lists its members. */
export class Static extends Schema.TaggedClass<Static, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Segment/Static",
)("Static", {
  /** The members, in id order. One since archived stays listed, and is left out when it is evaluated. */
  partyIds: Schema.Array(Party.PartyId).check(Schema.isMaxLength(maxMembers)),
}) {}

/** Who is in a segment. */
export const Definition = Schema.Union([Dynamic, Static]);

/** Who is in a segment. */
export type Definition = typeof Definition.Type;

/** A named set of parties. */
export class Segment extends Schema.Class<Segment, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Segment/Segment",
)({
  /** Its id. */
  id: SegmentId,
  /** What it is called. */
  name: Text,
  /** What it is for. */
  description: Schema.OptionFromNullOr(Text),
  /** Who is in it. */
  definition: Definition,
  /** The channel its parties must have agreed to marketing on, whoever evaluates it. */
  requiresConsent: Schema.OptionFromNullOr(Consent.Channel),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating a segment takes: the criteria of a dynamic one, or a static one, empty at first. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** What it is for. */
  description: Schema.optionalKey(Text),
  /** What its parties have in common; a segment made without it is static. */
  criteria: Schema.optionalKey(Criteria),
  /** The channel its parties must have agreed to marketing on. */
  requiresConsent: Schema.optionalKey(Consent.Channel),
});

/** What creating a segment takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a segment takes. What is left out stays; `None` clears. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** What it is for. */
  description: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** What its parties have in common, in place of all it had. For a dynamic segment only. */
  criteria: Schema.optionalKey(Criteria),
  /** The channel its parties must have agreed to marketing on. */
  requiresConsent: Schema.optionalKey(Schema.OptionFromNullOr(Consent.Channel)),
});

/** What updating a segment takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** The parties one call adds or removes. */
export const Members = Schema.NonEmptyArray(Party.PartyId).check(
  Schema.isMaxLength(maxMembersChanged),
);

/** The parties one call adds or removes. */
export type Members = typeof Members.Type;

/**
 * A condition made by an extension's own `where`, as a segment's criteria
 * store it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Segment from "@thomasfosterau/effect-biz-crm/Segment";
 *
 * const Loyalty = Extension.make({
 *   entity: "Party",
 *   namespace: "acme.loyalty",
 *   schema: Schema.Struct({ tier: Schema.Literals(["silver", "gold"]) }),
 * });
 *
 * const criterion = Effect.runSync(
 *   Effect.flatMap(Loyalty.where({ tier: "gold" }), Segment.where),
 * );
 * const criteria: Segment.Criteria = { roles: ["customer"], extensions: [criterion] };
 * console.log(criteria.extensions); // [{ namespace: "acme.loyalty", fields: [{ name: "tier", values: ["gold"] }] }]
 * ```
 */
export const where = ({ extension, fields }: Extension.Condition) =>
  BizError.decodeUnknown(Schema.toType(ExtensionCriterion))({
    namespace: extension.namespace,
    fields,
  });
