/**
 * The opportunity model: one sale a company hopes to make, and how far it
 * has got.
 *
 * An {@link Opportunity} is written only through `./Opportunities`.
 *
 * See {@link probabilityOf} for an example.
 *
 * @module
 */

import type * as DateTime from "effect/DateTime";
import type * as Query from "../Query.js";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import type * as Percentage from "../Percentage.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import * as Product from "../catalogue/Product.js";
import * as Party from "../party/Party.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Lead from "./Lead.js";
import * as Pipeline from "./Pipeline.js";

/** The kind of entity an opportunity is: what errors, events and extensions name. */
export const ENTITY = "Opportunity";

/** An opportunity's id. */
export const OpportunityId = Id.make("OpportunityId");

/** An opportunity's id. */
export type OpportunityId = typeof OpportunityId.Type;

/** Whether the sale is still to be made. */
export const Status = Schema.Literals(["open", "won", "lost"]);

/** Whether the sale is still to be made. */
export type Status = typeof Status.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What staff wrote, which may say anything about anybody. */
const Written = Text.pipe(PersonalData.annotate("contact"));

/** Why it was won or lost, in kebab case, for reports: `"price"`, `"no-decision"`. */
export const Reason = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** Why it was won or lost. */
export type Reason = typeof Reason.Type;

/** An amount of zero or more. */
const Amount = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money) || "Must not be negative", {
    identifier: "NonNegativeMoney",
    title: "Amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

const Competitors = Schema.Array(Text).check(Schema.isMaxLength(50));

const ProductIds = Schema.Array(Product.ProductId).check(Schema.isMaxLength(200));

/** When an opportunity entered a stage. */
export class StageEntry extends Schema.Class<StageEntry, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Opportunity/StageEntry",
)({
  /** The stage. */
  stageId: Pipeline.StageId,
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The actor who moved it there. */
  by: Schema.String,
}) {}

/** How a sale ended. */
export class Closing extends Schema.Class<Closing, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Opportunity/Closing",
)({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** Why it was won or lost. */
  reason: Schema.OptionFromNullOr(Reason),
  /** What more there is to say. */
  note: Schema.OptionFromNullOr(Written),
}) {}

/** One sale a company hopes to make. */
export class Opportunity extends Schema.Class<Opportunity, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Opportunity/Opportunity",
)({
  /** Its id. */
  id: OpportunityId,
  /** The company whose sale it is. */
  companyId: Tenancy.CompanyId,
  /** What it is called: `"Forty chairs for the Fitzroy office"`. */
  name: Written,
  /** Who would buy. */
  partyId: Party.PartyId,
  /** The person there to talk to. */
  contactId: Schema.OptionFromNullOr(Party.PartyId),
  /** The staff account that works it. */
  owner: Schema.OptionFromNullOr(Party.Account),
  /** Its pipeline. */
  pipelineId: Pipeline.PipelineId,
  /** The stage it is in, or was in when it closed. */
  stageId: Pipeline.StageId,
  /** What it is expected to be worth. */
  value: Schema.OptionFromNullOr(Amount),
  /** The day it is expected to close. */
  closeOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** How likely it is, when that is not its stage's probability. */
  probability: Schema.OptionFromNullOr(Pipeline.Probability),
  /** Who else would sell to them. */
  competitors: Schema.Array(Text),
  /** The catalogue's products they are interested in. The ids are not looked up. */
  productIds: Schema.Array(Product.ProductId),
  /** The lead it came from. */
  leadId: Schema.OptionFromNullOr(Lead.LeadId),
  /** Whether the sale is still to be made. */
  status: Status,
  /** How it ended, once it has. */
  closing: Schema.OptionFromNullOr(Closing),
  /** Every stage it has been in, first to last. */
  history: Schema.NonEmptyArray(StageEntry),
  /** When it was opened. */
  openedAt: Schema.DateTimeUtcFromString,
  /** When it last changed stage, or an activity about it was done. */
  lastActivityAt: Schema.DateTimeUtcFromString,
  /** The host's own fields (`./Extension`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/**
 * How likely an open opportunity is to be won: its own probability, or else
 * its stage's.
 *
 * @example
 * ```ts
 * import { BigDecimal, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
 *
 * const percent = (value: string) =>
 *   new Percentage.Percentage({ value: Decimal.make(value) });
 *
 * const likely = Opportunity.probabilityOf(
 *   { probability: Option.none() },
 *   { probability: percent("60") },
 * );
 * console.log(BigDecimal.format(likely.value)); // "60"
 * ```
 */
export const probabilityOf = (
  { probability }: Pick<Opportunity, "probability">,
  stage: Pick<Pipeline.Stage, "probability">,
): Percentage.Percentage => Option.getOrElse(probability, () => stage.probability);

const isGiven = {
  contactId: ({ contactId }: Pick<Opportunity, "contactId">) => Option.isSome(contactId),
  owner: ({ owner }: Pick<Opportunity, "owner">) => Option.isSome(owner),
  value: ({ value }: Pick<Opportunity, "value">) => Option.isSome(value),
  closeOn: ({ closeOn }: Pick<Opportunity, "closeOn">) => Option.isSome(closeOn),
  competitors: ({ competitors }: Pick<Opportunity, "competitors">) =>
    Array.isReadonlyArrayNonEmpty(competitors),
  productIds: ({ productIds }: Pick<Opportunity, "productIds">) =>
    Array.isReadonlyArrayNonEmpty(productIds),
} satisfies {
  readonly [K in Pipeline.RequiredField]: (opportunity: Pick<Opportunity, K>) => boolean;
};

/** What a stage requires that an opportunity has not. */
export const missingFor = (
  opportunity: Pick<Opportunity, Pipeline.RequiredField>,
  { requiredFields }: Pick<Pipeline.Stage, "requiredFields">,
): ReadonlyArray<Pipeline.RequiredField> =>
  Array.filter(requiredFields, (field) => !isGiven[field](opportunity));

/** What creating an opportunity for a party that is known takes, without the party. */
const terms = {
  /** What it is called. */
  name: Written,
  /** The pipeline to put it in. */
  pipelineId: Pipeline.PipelineId,
  /** The stage to start in: the first that is not retired by default. */
  stageId: Schema.optionalKey(Pipeline.StageId),
  /** The staff account that works it. */
  owner: Schema.optionalKey(Party.Account),
  /** What it is expected to be worth. */
  value: Schema.optionalKey(Amount),
  /** The day it is expected to close. */
  closeOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How likely it is, when that is not its stage's probability. */
  probability: Schema.optionalKey(Pipeline.Probability),
  /** Who else would sell to them. */
  competitors: Schema.optionalKey(Competitors),
  /** The catalogue's products they are interested in. The ids are not looked up. */
  productIds: Schema.optionalKey(ProductIds),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
};

/** What creating an opportunity takes. */
export const CreateInput = Schema.Struct({
  ...terms,
  /** Who would buy. */
  partyId: Party.PartyId,
  /** The person there to talk to. */
  contactId: Schema.optionalKey(Party.PartyId),
});

/** What creating an opportunity takes. */
export type CreateInput = typeof CreateInput.Type;

/** What converting a lead to an opportunity takes: who buys is what the lead becomes. */
export const ConvertInput = Schema.Struct({
  ...terms,
  /** What the lead converts to, as `Leads.convert` takes it. */
  convertTo: Schema.optionalKey(Lead.ConvertInput),
});

/** What converting a lead to an opportunity takes. */
export type ConvertInput = typeof ConvertInput.Type;

/** What updating an opportunity takes. What is left out stays; `None` clears; a list replaces the one there is. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Written),
  /** The person there to talk to. */
  contactId: Schema.optionalKey(Schema.OptionFromNullOr(Party.PartyId)),
  /** The staff account that works it. */
  owner: Schema.optionalKey(Schema.OptionFromNullOr(Party.Account)),
  /** What it is expected to be worth. */
  value: Schema.optionalKey(Schema.OptionFromNullOr(Amount)),
  /** The day it is expected to close. */
  closeOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** How likely it is; `None` for its stage's probability. */
  probability: Schema.optionalKey(Schema.OptionFromNullOr(Pipeline.Probability)),
  /** Who else would sell to them. */
  competitors: Schema.optionalKey(Competitors),
  /** The catalogue's products they are interested in. The ids are not looked up. */
  productIds: Schema.optionalKey(ProductIds),
  /** The host's own fields, added to those it has. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The namespaces of the host's fields to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** What updating an opportunity takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** What moving an opportunity takes: the stage, and any changes to make on the way, such as what it requires. */
export const MoveInput = Schema.Struct({
  ...UpdateInput.fields,
  /** The stage to move it to. */
  stageId: Pipeline.StageId,
});

/** What moving an opportunity takes. */
export type MoveInput = typeof MoveInput.Type;

/** What winning or losing an opportunity takes. */
export const CloseInput = Schema.Struct({
  /** Why it was won or lost. */
  reason: Schema.optionalKey(Reason),
  /** What more there is to say. */
  note: Schema.optionalKey(Written),
});

/** What winning or losing an opportunity takes. */
export type CloseInput = typeof CloseInput.Type;

/** Days, both included. */
export interface Period {
  /** The first day. */
  readonly from?: CalendarDate.CalendarDate;
  /** The last day. */
  readonly to?: CalendarDate.CalendarDate;
}

/** Opportunities of a stage that nothing has happened to since a time. */
export interface Inactive {
  /** The stage. */
  readonly stageId: Pipeline.StageId;
  /** Their last activity was before this. */
  readonly before: DateTime.Utc;
}

/**
 * A query over opportunities: core's `Query` (`eq: { status, pipelineId }`,
 * `in: { stageId }`), whose `search` matches the name, and conditions of its
 * own. All must hold.
 */
export interface OpportunityQuery extends Query.Query<Opportunity> {
  /** Opportunities with any of these parties, as the buyer or as the contact. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Opportunities any of these staff accounts work. */
  readonly owners?: ReadonlyArray<Party.Account>;
  /** Opportunities expected to close within this period; one with no day is not. */
  readonly closing?: Period;
  /** Opportunities any of these describes. */
  readonly inactive?: ReadonlyArray<Inactive>;
}
