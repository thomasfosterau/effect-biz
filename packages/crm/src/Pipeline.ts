/**
 * The pipeline model: the stages a company's sales go through, from the
 * first conversation to an answer.
 *
 * A {@link Pipeline} is written only through `./Pipelines`. Its stages are
 * retired rather than removed, so that an opportunity's history always names
 * one it has.
 *
 * See {@link stageOf} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The kind of entity a pipeline is: what errors and events name. */
export const ENTITY = "Pipeline";

/** A pipeline's id. */
export const PipelineId = Id.make("PipelineId");

/** A pipeline's id. */
export type PipelineId = typeof PipelineId.Type;

/** The id of one of a pipeline's stages. */
export const StageId = Id.make("StageId");

/** A stage's id within its pipeline. */
export type StageId = typeof StageId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

const hundred = BigDecimal.fromBigInt(100n);

/** How likely a sale is, from 0 to 100 percent. */
export const Probability = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) =>
      !BigDecimal.isNegative(value) && BigDecimal.isLessThanOrEqualTo(value, hundred),
    {
      identifier: "Probability",
      title: "Probability",
      description: "A percentage from 0 to 100",
      expected: "a percentage from 0 to 100",
    },
  ),
);

/** What a stage may require an opportunity in it to have. */
export const RequiredField = Schema.Literals([
  "contactId",
  "owner",
  "value",
  "closeOn",
  "competitors",
]);

/** What a stage may require an opportunity in it to have. */
export type RequiredField = typeof RequiredField.Type;

const stageFields = {
  /** What it is called. */
  name: Text,
  /** How likely an opportunity in it is to be won, unless it says otherwise. */
  probability: Probability,
  /** What an open opportunity in it must have. */
  requiredFields: Schema.Array(RequiredField),
  /** How many days without activity before an opportunity in it is rotting; never when it is `None`. */
  rotsAfterDays: Schema.OptionFromNullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  /** Whether it takes no more opportunities. Those in it stay until they are moved. */
  isRetired: Schema.Boolean,
};

/** One of a pipeline's stages. */
export class Stage extends Schema.Class<Stage, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Pipeline/Stage",
)({
  /** Its id within the pipeline. */
  id: StageId,
  ...stageFields,
}) {}

/** The stages a company's sales go through. */
export class Pipeline extends Schema.Class<Pipeline, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Pipeline/Pipeline",
)({
  /** Its id. */
  id: PipelineId,
  /** The company whose sales they are. */
  companyId: Tenancy.CompanyId,
  /** What it is called. */
  name: Text,
  /** Its stages, first to last. */
  stages: Schema.NonEmptyArray(Stage),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** A stage as a command gives it. */
export const StageInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** How likely an opportunity in it is to be won. */
  probability: Probability,
  /** What an open opportunity in it must have: nothing by default. */
  requiredFields: Schema.optionalKey(stageFields.requiredFields),
  /** How many days without activity before an opportunity in it is rotting. */
  rotsAfterDays: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  /** Whether it takes no more opportunities. */
  isRetired: Schema.optionalKey(Schema.Boolean),
});

/** A stage as a command gives it. */
export type StageInput = typeof StageInput.Type;

/** What creating a pipeline takes. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** Its stages, first to last. */
  stages: Schema.NonEmptyArray(StageInput),
});

/** What creating a pipeline takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a pipeline takes. What is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** All its stages, first to last: those it has by their id, and new ones without. None may be left out. */
  stages: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.Struct({ ...StageInput.fields, id: Schema.optionalKey(StageId) })),
  ),
});

/** What updating a pipeline takes. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * One of a pipeline's stages, by id.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Pipeline from "@thomasfosterau/effect-biz-crm/Pipeline";
 *
 * const qualified = new Pipeline.Stage({
 *   id: Pipeline.StageId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   name: "Qualified",
 *   probability: new Percentage.Percentage({ value: Decimal.make("20") }),
 *   requiredFields: ["value"],
 *   rotsAfterDays: Option.some(14),
 *   isRetired: false,
 * });
 * const found = Pipeline.stageOf({ stages: [qualified] }, qualified.id);
 * console.log(Option.map(found, ({ name }) => name)); // Some("Qualified")
 * ```
 */
export const stageOf = ({ stages }: Pick<Pipeline, "stages">, id: StageId): Option.Option<Stage> =>
  Arr.findFirst(stages, (stage) => stage.id === id);
