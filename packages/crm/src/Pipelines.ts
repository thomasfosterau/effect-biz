/**
 * The pipeline service: setting up the stages a company's sales go through.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./PipelineEvent`)
 * in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Commands from "./internal/pipelines.js";
import { authorizing, validated } from "./internal/service.js";
import * as Pipeline from "./Pipeline.js";
import * as PipelineEvent from "./PipelineEvent.js";
import * as PipelineRepository from "./PipelineRepository.js";

/** The verbs of {@link actions}. */
export type Verb = "create" | "read" | "list" | "update" | "archive" | "restore";

/** The actions this service authorises, on `Pipeline::"<id>"` or `Pipeline::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"pipeline", Verb> = Authorization.catalogue({
  resource: "pipeline",
  entityType: Pipeline.ENTITY,
  verbs: ["create", "read", "list", "update", "archive", "restore"],
});

/** The pipeline service's shape. */
export interface Service {
  /** Creates a pipeline for the current company. */
  readonly create: (
    input: Pipeline.CreateInput,
  ) => Effect.Effect<
    Pipeline.Pipeline,
    Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The pipeline with this id, archived or not. */
  readonly get: (
    id: Pipeline.PipelineId,
  ) => Effect.Effect<
    Pipeline.Pipeline,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's pipelines: `eq: { companyId }` for a company's. */
  readonly find: (
    query: Query.Query<Pipeline.Pipeline>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Pipeline.Pipeline>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /**
   * Renames the pipeline, and changes, adds, retires or reorders its
   * stages. One left out is refused (`crm.stage-removed`). A stage that
   * requires more does so of an opportunity in it from its next change.
   */
  readonly update: (
    id: Pipeline.PipelineId,
    input: Pipeline.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Pipeline.Pipeline,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Archives the pipeline: it takes no new opportunity, and those it has go on. */
  readonly archive: (
    id: Pipeline.PipelineId,
    version?: number,
  ) => Effect.Effect<Pipeline.Pipeline, Parties.CommandError, Parties.CallContext>;
  /** Restores an archived pipeline. */
  readonly restore: (
    id: Pipeline.PipelineId,
    version?: number,
  ) => Effect.Effect<Pipeline.Pipeline, Parties.CommandError, Parties.CallContext>;
}

/**
 * The pipeline service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Pipelines extends Context.Service<Pipelines, Service>()(
  "@effect-biz-crm/Pipelines/Pipelines",
) {}

const dependencies = Effect.all(
  {
    pipelines: Effect.service(PipelineRepository.PipelineRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

type StageInput = NonNullable<Pipeline.UpdateInput["stages"]>[number];

const serviceOf = ({
  pipelines,
  unitOfWork,
  recorder,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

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
          requiredFields: Arr.dedupe(requiredFields ?? []),
          rotsAfterDays: Option.fromUndefinedOr(rotsAfterDays),
          isRetired: isRetired ?? false,
        }),
    );

  const setArchived = Effect.fnUntraced(function* (
    verb: "archive" | "restore",
    id: Pipeline.PipelineId,
    version?: number,
  ) {
    yield* authorize(verb, id);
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
    create: Effect.fn("Pipelines.create")(function* (raw) {
      const { name, stages: given } = yield* validated(Pipeline.CreateInput, raw);
      yield* authorize("create", "*");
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
    get: Effect.fn("Pipelines.get")(function* (id) {
      yield* authorize("read", id);
      return yield* pipelines.get(id);
    }),
    find: Effect.fn("Pipelines.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* pipelines.find(query, request);
    }),
    update: Effect.fn("Pipelines.update")(function* (id, raw, version) {
      const { name, stages: given } = yield* validated(Pipeline.UpdateInput, raw);
      yield* authorize("update", id);
      const stages =
        given === undefined
          ? {}
          : { stages: yield* Effect.forEach(given, settle, { concurrency: 1 }) };
      const { stages: held } = yield* pipelines.get(id);
      const named = Arr.flatMap(given ?? [], (stage) => Arr.fromNullishOr(stage.id));
      if (
        Arr.dedupe(named).length < named.length ||
        !Arr.every(named, (stageId) => Option.isSome(Pipeline.stageOf({ stages: held }, stageId)))
      ) {
        return yield* BizError.invalid(["stages"], "Names a stage twice, or one it has not");
      }
      const command = new Commands.Update({ ...(name !== undefined && { name }), ...stages });
      return yield* transact(pipelines.execute(Commands.aggregate, id, command, version)).pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );
    }),
    archive: Effect.fn("Pipelines.archive")(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fn("Pipelines.restore")(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
  };
};

/**
 * The {@link Pipelines} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PipelineRepository from "@thomasfosterau/effect-biz-crm/PipelineRepository";
 * import * as Pipelines from "@thomasfosterau/effect-biz-crm/Pipelines";
 *
 * const percent = (value: string) =>
 *   new Percentage.Percentage({ value: Decimal.make(value) });
 *
 * const program = Effect.gen(function* () {
 *   const pipelines = yield* Pipelines.Pipelines;
 *   const { stages } = yield* pipelines.create({
 *     name: "New business",
 *     stages: [
 *       { name: "Qualified", probability: percent("20"), rotsAfterDays: 14 },
 *       { name: "Proposal", probability: percent("60"), requiredFields: ["value", "closeOn"] },
 *     ],
 *   });
 *   return stages.map(({ name }) => name);
 * });
 *
 * const layer = Pipelines.layer.pipe(
 *   Layer.provide([
 *     PipelineRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["Qualified", "Proposal"]
 * ```
 */
export const layer: Layer.Layer<
  Pipelines,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Pipelines, Effect.map(dependencies, serviceOf));
