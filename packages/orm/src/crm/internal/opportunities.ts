/** What `Opportunities` does, over the stores. */

import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { CrmStores } from "./stores.js";
import type * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Forecast from "@thomasfosterau/effect-biz/crm/Forecast";
import { OpportunityCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import * as OpportunityEvent from "@thomasfosterau/effect-biz/crm/OpportunityEvent";
import * as Pipeline from "@thomasfosterau/effect-biz/crm/Pipeline";

const dependencies = Effect.all(
  {
    opportunities: CrmStores.from("opportunities"),
    pipelines: CrmStores.from("pipelines"),
    parties: Effect.service(PartyRepository.PartyRepository),
    leads: Effect.service(Leads.Leads),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

/** Who an opportunity is with, and where it came from, its parties settled. */
type With = Pick<Opportunity.Opportunity, "partyId" | "contactId" | "leadId">;

/** One of a pipeline's stages, or a refusal of the id. */
const stageIn = (pipeline: Pipeline.Pipeline, id: Pipeline.StageId) =>
  Effect.fromOption(Pipeline.stageOf(pipeline, id), () =>
    BizError.invalid(["stageId"], "Not a stage of the opportunity's pipeline"),
  );

const providerOf = ({
  opportunities,
  pipelines,
  parties,
  leads,
  unitOfWork,
  recorder,
  registry,
  ids,
}: Effect.Success<typeof dependencies>): Opportunities.Implementation => {
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  const survivor = (id: Party.PartyId) =>
    Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

  /** Runs an opportunity's own command; the caller opens the transaction. */
  const execute = (id: Opportunity.OpportunityId, command: Commands.Command, version?: number) =>
    opportunities
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  /** The current company's pipeline that a new opportunity goes in, and the stage it starts in. */
  const startOf = Effect.fnUntraced(function* ({
    pipelineId,
    stageId,
  }: Pick<Opportunity.CreateInput, "pipelineId" | "stageId">) {
    const companyId = yield* Tenancy.currentCompany;
    const pipeline = yield* pipelines.get(pipelineId);
    if (pipeline.companyId !== companyId) {
      return yield* BizError.invalid(["pipelineId"], "Not a pipeline of the current company");
    }
    if (Audit.isArchived(pipeline)) {
      return yield* new BizError.BusinessRuleViolation({
        code: "crm.pipeline-archived",
        reason: "An archived pipeline takes no more opportunities",
      });
    }
    const first = Array.findFirst(pipeline.stages, ({ isRetired }) => !isRetired);
    const stage = yield* stageIn(
      pipeline,
      stageId ?? Option.getOrElse(first, () => Array.headNonEmpty(pipeline.stages)).id,
    );
    yield* Commands.checkOpen(stage);

    return stage;
  });

  /** Stores an opportunity and records its event; the caller opens the transaction. */
  const open = Effect.fnUntraced(function* (
    id: Opportunity.OpportunityId,
    input: Omit<Opportunity.CreateInput, "partyId" | "contactId">,
    stage: Pipeline.Stage,
    extensions: Extension.Extensions,
    party: With,
  ) {
    const audit = yield* Audit.created;
    const { id: by } = yield* Actor.current;
    const at = audit.createdAt;
    const opportunity = new Opportunity.Opportunity({
      ...party,
      id,
      companyId: yield* Tenancy.currentCompany,
      name: input.name,
      owner: Option.fromUndefinedOr(input.owner),
      pipelineId: input.pipelineId,
      stageId: stage.id,
      value: Option.fromUndefinedOr(input.value),
      closeOn: Option.fromUndefinedOr(input.closeOn),
      probability: Option.fromUndefinedOr(input.probability),
      competitors: input.competitors ?? [],
      productIds: Array.dedupe(input.productIds ?? []),
      status: "open",
      closing: Option.none(),
      history: [new Opportunity.StageEntry({ stageId: stage.id, at, by })],
      openedAt: at,
      lastActivityAt: at,
      extensions,
      audit,
    });
    yield* Commands.checkRequired(opportunity, stage);
    yield* opportunities.insert(opportunity).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    yield* recorder.record(
      OpportunityEvent.Created.of({
        aggregate: { kind: Opportunity.ENTITY, id, version: audit.version },
        payload: {
          ...Commands.named(id, opportunity),
          leadId: party.leadId,
          owner: opportunity.owner,
          extensions: registry.publishable(Opportunity.ENTITY, extensions),
        },
      }),
    );

    return opportunity;
  });

  /** Changes an opportunity against its pipeline as it is now, at the version the pipeline was read for. */
  const change = Effect.fnUntraced(function* (
    id: Opportunity.OpportunityId,
    { stageId, ...input }: Opportunity.UpdateInput & { readonly stageId?: Pipeline.StageId },
    version?: number,
  ) {
    const { extensions, contactId, ...rest } = input;
    const checked =
      extensions === undefined
        ? {}
        : { extensions: yield* registry.validate(Opportunity.ENTITY, extensions) };
    return yield* transact(
      Effect.gen(function* () {
        const current = yield* opportunities.get(id);
        const stage = yield* stageIn(
          yield* pipelines.get(current.pipelineId),
          stageId ?? current.stageId,
        );
        const settled =
          contactId === undefined
            ? {}
            : {
                contactId: Option.isSome(contactId)
                  ? Option.some(yield* survivor(contactId.value))
                  : contactId,
              };
        const { id: by } = yield* Actor.current;
        const command = new Commands.Change({
          input: { ...rest, ...checked, ...settled },
          stage,
          at: yield* DateTime.now,
          by,
        });
        return yield* execute(id, command, version ?? current.audit.version);
      }),
    );
  });

  /** A command that closes or reopens, which no business rule refuses. */
  const close = (id: Opportunity.OpportunityId, command: Commands.Command, version?: number) =>
    transact(execute(id, command, version)).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
    );

  const end = Effect.fnUntraced(function* (
    status: "won" | "lost",
    id: Opportunity.OpportunityId,
    { reason, note }: Opportunity.CloseInput,
    version?: number,
  ) {
    const closing = new Opportunity.Closing({
      at: yield* DateTime.now,
      reason: Option.fromUndefinedOr(reason),
      note: Option.fromUndefinedOr(note),
    });
    return yield* close(id, new Commands.Close({ status, closing }), version);
  });

  const setArchived = Effect.fnUntraced(function* (
    verb: "archive" | "restore",
    id: Opportunity.OpportunityId,
    version?: number,
  ) {
    return yield* transact(
      Effect.gen(function* () {
        const current = version ?? (yield* opportunities.get(id)).audit.version;
        const opportunity = yield* opportunities[verb](id, current);
        const event = verb === "archive" ? OpportunityEvent.Archived : OpportunityEvent.Restored;
        yield* recorder.record(
          event.of({
            aggregate: { kind: Opportunity.ENTITY, id, version: opportunity.audit.version },
            payload: Commands.named(id, opportunity),
          }),
        );

        return opportunity;
      }),
    );
  });

  const newId = Effect.provideService(Id.generate(Opportunity.OpportunityId), Id.IdGenerator, ids);

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* newId;
      const extensions = yield* registry.validate(Opportunity.ENTITY, input.extensions ?? {});
      return yield* transact(
        Effect.gen(function* () {
          const stage = yield* startOf(input);
          return yield* open(id, input, stage, extensions, {
            partyId: yield* survivor(input.partyId),
            contactId:
              input.contactId === undefined
                ? Option.none()
                : Option.some(yield* survivor(input.contactId)),
            leadId: Option.none(),
          });
        }),
      );
    }),
    convertLead: Effect.fnUntraced(function* (leadId, input, version) {
      const id = yield* newId;
      const extensions = yield* registry.validate(Opportunity.ENTITY, input.extensions ?? {});
      return yield* transact(
        Effect.gen(function* () {
          const stage = yield* startOf(input);
          const lead = yield* leads.convert(leadId, input.convertTo, version);
          const { partyId, contactId } = yield* Effect.orDie(Effect.fromOption(lead.conversion));
          const opportunity = yield* open(id, input, stage, extensions, {
            partyId,
            contactId,
            leadId: Option.some(leadId),
          });

          return { lead, opportunity };
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* opportunities.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Opportunity.ENTITY, query.extensions);
      return yield* opportunities.find(query, request);
    }),
    findRotting: Effect.fnUntraced(function* (pipelineId, request) {
      const { stages } = yield* pipelines.get(pipelineId);
      const now = yield* DateTime.now;
      const inactive = Array.flatMap(stages, ({ id: stageId, rotsAfterDays }) =>
        Option.toArray(
          Option.map(rotsAfterDays, (days) => ({
            stageId,
            before: DateTime.subtract(now, { days }),
          })),
        ),
      );
      return yield* opportunities.find({ eq: { status: "open", pipelineId }, inactive }, request);
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, input, version);
    }),
    move: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, input, version);
    }),
    win: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* end("won", id, input, version);
    }),
    lose: Effect.fnUntraced(function* (id, input = {}, version) {
      return yield* end("lost", id, input, version);
    }),
    reopen: Effect.fnUntraced(function* (id, version) {
      return yield* close(id, new Commands.Reopen({ at: yield* DateTime.now }), version);
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    forecast: Effect.fnUntraced(function* (input) {
      const { pipelineId } = input;
      const pipeline = yield* pipelines.get(pipelineId);
      const closing = Struct.pick(input, ["from", "to"]);
      const found = yield* everyPage((request) =>
        opportunities.find(
          {
            eq: { status: "open", pipelineId },
            ...(input.owners !== undefined && { owners: input.owners }),
            ...(Array.isReadonlyArrayNonEmpty(Struct.keys(closing)) && { closing }),
          },
          request,
        ),
      );

      return Forecast.forecastOf(pipeline, found);
    }),
    metrics: Effect.fnUntraced(function* ({ pipelineId, owners, from, to }) {
      const pipeline = yield* pipelines.get(pipelineId);
      const openedAt = {
        ...(from !== undefined && { gte: from }),
        ...(to !== undefined && { lt: to }),
      };
      const found = yield* everyPage((request) =>
        opportunities.find(
          {
            eq: { pipelineId },
            range: { openedAt },
            ...(owners !== undefined && { owners }),
          },
          request,
        ),
      );

      return Forecast.metricsOf(pipeline, found);
    }),
  };
};

/** The provider of `Opportunities`. */
export const opportunities = Effect.map(dependencies, providerOf);
