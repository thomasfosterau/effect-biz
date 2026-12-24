import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Pipeline from "../Pipeline.js";
import * as PipelineEvent from "../PipelineEvent.js";

/** A pipeline as an effect-domain type and aggregate, with the event its commands record. */
export const entity = Entity.make(Pipeline.ENTITY, Pipeline.Pipeline, {
  events: [PipelineEvent.Updated],
});

/** Renames the pipeline and sets its stages, each with its id. */
export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdatePipeline",
  {
    name: Schema.optionalKey(Schema.String),
    stages: Schema.optionalKey(Schema.NonEmptyArray(Schema.toType(Pipeline.Stage))),
  },
) {}

/** Refuses a pipeline that no opportunity could enter. */
export const checkStages = (stages: ReadonlyArray<Pipeline.Stage>) =>
  Arr.every(stages, ({ isRetired }) => isRetired)
    ? Effect.fail(BizError.invalid(["stages"], "At least one stage must not be retired"))
    : Effect.void;

/** A pipeline's aggregate, deciding every command of `./Pipelines`. */
export const aggregate = entity.aggregate.handles(Update, (pipeline, input, { id }) =>
  Effect.gen(function* () {
    const { companyId, name, stages } = pipeline.fields;
    const next = { name: input.name ?? name, stages: input.stages ?? stages };
    if (!Arr.every(stages, (stage) => Arr.some(next.stages, (each) => each.id === stage.id))) {
      return yield* new BizError.BusinessRuleViolation({
        code: "crm.stage-removed",
        reason: "A stage is retired, not removed: opportunities' histories name it",
      });
    }
    yield* checkStages(next.stages);
    return Eq.equals(next, Struct.pick(pipeline.fields, ["name", "stages"]))
      ? Decision.unchanged
      : Decision.accept(Type.patch(pipeline, next), [
          PipelineEvent.Updated.happened({ pipelineId: id, companyId }),
        ]);
  }),
);
