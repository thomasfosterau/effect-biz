/** What `Pipelines` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { CrmStores } from "./stores.js";
import type * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PipelineCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import * as Pipeline from "@thomasfosterau/effect-biz/crm/Pipeline";
import * as PipelineEvent from "@thomasfosterau/effect-biz/crm/PipelineEvent";

const dependencies = Effect.all(
  {
    pipelines: CrmStores.from("pipelines"),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

type StageInput = NonNullable<Pipeline.UpdateInput["stages"]>[number];

const providerOf = ({
  pipelines,
  unitOfWork,
  recorder,
  ids,
}: Effect.Success<typeof dependencies>): Pipelines.Implementation => {
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  const record = (
    event:
      | typeof PipelineEvent.Created
      | typeof PipelineEvent.Archived
      | typeof PipelineEvent.Restored,
    { id, companyId, audit }: Pipeline.Pipeline,
  ) =>
    recorder.record(
      event.of({
        aggregate: { kind: Pipeline.ENTITY, id, version: audit.version },
        payload: { pipelineId: id, companyId },
      }),
    );

  /** A stage as it is stored, with an id of its own when it is new. */
  const settle = ({ id, requiredFields, rotsAfterDays, isRetired, ...rest }: StageInput) =>
    Effect.map(
      id === undefined
        ? Effect.provideService(Id.generate(Pipeline.StageId), Id.IdGenerator, ids)
        : Effect.succeed(id),
      (stageId) =>
        new Pipeline.Stage({
          ...rest,
          id: stageId,
          requiredFields: Array.dedupe(requiredFields ?? []),
          rotsAfterDays: Option.fromUndefinedOr(rotsAfterDays),
          isRetired: isRetired ?? false,
        }),
    );

  const setArchived = Effect.fnUntraced(function* (
    verb: "archive" | "restore",
    id: Pipeline.PipelineId,
    version?: number,
  ) {
    return yield* transact(
      Effect.gen(function* () {
        const current = version ?? (yield* pipelines.get(id)).audit.version;
        const pipeline = yield* pipelines[verb](id, current);
        yield* record(
          verb === "archive" ? PipelineEvent.Archived : PipelineEvent.Restored,
          pipeline,
        );

        return pipeline;
      }),
    );
  });

  return {
    create: Effect.fnUntraced(function* ({ name, stages: given }) {
      const stages = yield* Effect.forEach(given, settle, { concurrency: 1 });
      yield* Commands.checkStages(stages);
      const pipeline = new Pipeline.Pipeline({
        id: yield* Effect.provideService(Id.generate(Pipeline.PipelineId), Id.IdGenerator, ids),
        companyId: yield* Tenancy.currentCompany,
        name,
        stages,
        audit: yield* Audit.created,
      });
      yield* transact(
        Effect.andThen(pipelines.insert(pipeline), record(PipelineEvent.Created, pipeline)),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));

      return pipeline;
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* pipelines.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* pipelines.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { name, stages: given }, version) {
      const stages =
        given === undefined
          ? {}
          : { stages: yield* Effect.forEach(given, settle, { concurrency: 1 }) };
      const { stages: held } = yield* pipelines.get(id);
      const named = Array.flatMap(given ?? [], (stage) => Array.fromNullishOr(stage.id));
      if (
        Array.dedupe(named).length < named.length ||
        !Array.every(named, (stageId) => Option.isSome(Pipeline.stageOf({ stages: held }, stageId)))
      ) {
        return yield* BizError.invalid(["stages"], "Names a stage twice, or one it has not");
      }
      const command = new Commands.Update({ ...(name !== undefined && { name }), ...stages });
      return yield* transact(pipelines.execute(Commands.aggregate, id, command, version)).pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
  };
};

/** The provider of `Pipelines`. */
export const pipelines = Effect.map(dependencies, providerOf);
