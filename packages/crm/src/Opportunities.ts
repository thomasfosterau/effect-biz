/**
 * The opportunity service: working the sales a company hopes to make through
 * their pipeline, and saying what they add up to.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event
 * (`./OpportunityEvent`) in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Forecast from "./Forecast.js";
import * as Commands from "./internal/opportunities.js";
import { everyPage } from "./internal/pages.js";
import { authorizing, validated } from "./internal/service.js";
import type * as Lead from "./Lead.js";
import * as Leads from "./Leads.js";
import * as Opportunity from "./Opportunity.js";
import * as OpportunityEvent from "./OpportunityEvent.js";
import * as OpportunityRepository from "./OpportunityRepository.js";
import * as Pipeline from "./Pipeline.js";
import * as PipelineRepository from "./PipelineRepository.js";

/** The verbs of {@link actions}. */
export type Verb =
  | "create"
  | "read"
  | "list"
  | "update"
  | "close"
  | "archive"
  | "restore"
  | "forecast";

/**
 * The actions this service authorises, on `Opportunity::"<id>"` or
 * `Opportunity::"*"`, for the host's `AuthorizationModel`. `close` is to win,
 * lose and reopen one; `forecast` is every total, whoever's sales they are.
 */
export const actions: Authorization.Catalogue<"opportunity", Verb> = Authorization.catalogue({
  resource: "opportunity",
  entityType: Opportunity.ENTITY,
  verbs: ["create", "read", "list", "update", "close", "archive", "restore", "forecast"],
});

type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;
type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The opportunity service's shape. */
export interface Service {
  /**
   * Opens an opportunity for the current company, in one of its pipelines. A
   * party merged into another is stored as its survivor. What the stage
   * requires and the input lacks is a `ValidationError` that names each field.
   */
  readonly create: (
    input: Opportunity.CreateInput,
  ) => Effect.Effect<
    Opportunity.Opportunity,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Converts a lead (`Leads.convert`) and opens an opportunity for the party
   * it becomes, together or not at all. It takes what both take.
   */
  readonly convertLead: (
    leadId: Lead.LeadId,
    input: Opportunity.ConvertInput,
    version?: number,
  ) => Effect.Effect<
    { readonly lead: Lead.Lead; readonly opportunity: Opportunity.Opportunity },
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The opportunity with this id, archived or not. */
  readonly get: (
    id: Opportunity.OpportunityId,
  ) => Effect.Effect<Opportunity.Opportunity, ReadError, Parties.CallContext>;
  /** One page of the opportunities that match. */
  readonly find: (
    query: OpportunityRepository.OpportunityQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Opportunity.Opportunity>, FindError, Parties.CallContext>;
  /** One page of a pipeline's open opportunities that have gone without activity for longer than their stage allows. */
  readonly findRotting: (
    pipelineId: Pipeline.PipelineId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Opportunity.Opportunity>,
    FindError | BizError.NotFound,
    Parties.CallContext
  >;
  /** Changes an open opportunity, which keeps what its stage requires. */
  readonly update: (
    id: Opportunity.OpportunityId,
    input: Opportunity.UpdateInput,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, ChangeError, Parties.CallContext>;
  /**
   * Moves an open opportunity to another stage of its pipeline, forwards or
   * back, with any changes the stage requires. One that is retired takes
   * none (`crm.stage-retired`).
   */
  readonly move: (
    id: Opportunity.OpportunityId,
    input: Opportunity.MoveInput,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, ChangeError, Parties.CallContext>;
  /** Marks an open opportunity won. */
  readonly win: (
    id: Opportunity.OpportunityId,
    input?: Opportunity.CloseInput,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, Parties.CommandError, Parties.CallContext>;
  /** Marks an open opportunity lost. */
  readonly lose: (
    id: Opportunity.OpportunityId,
    input?: Opportunity.CloseInput,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, Parties.CommandError, Parties.CallContext>;
  /** Opens one that was won or lost again, in the stage it was in. */
  readonly reopen: (
    id: Opportunity.OpportunityId,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, Parties.CommandError, Parties.CallContext>;
  /** Archives an opportunity entered by mistake: no list, forecast or metric counts it. */
  readonly archive: (
    id: Opportunity.OpportunityId,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, Parties.CommandError, Parties.CallContext>;
  /** Restores an archived opportunity. */
  readonly restore: (
    id: Opportunity.OpportunityId,
    version?: number,
  ) => Effect.Effect<Opportunity.Opportunity, Parties.CommandError, Parties.CallContext>;
  /**
   * What a pipeline's open opportunities add up to, in full and weighted by
   * how likely each is. Given a day, those with no expected close are left
   * out. It takes `opportunity:forecast` on `Opportunity::"*"`.
   */
  readonly forecast: (
    input: Forecast.ForecastInput,
  ) => Effect.Effect<Forecast.Forecast, FindError | BizError.NotFound, Parties.CallContext>;
  /** How the opportunities a pipeline took in a period have gone. It takes `opportunity:forecast` on `Opportunity::"*"`. */
  readonly metrics: (
    input: Forecast.MetricsInput,
  ) => Effect.Effect<Forecast.Metrics, FindError | BizError.NotFound, Parties.CallContext>;
}

/**
 * The opportunity service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Opportunities extends Context.Service<Opportunities, Service>()(
  "@effect-biz-crm/Opportunities/Opportunities",
) {}

const dependencies = Effect.all(
  {
    opportunities: Effect.service(OpportunityRepository.OpportunityRepository),
    pipelines: Effect.service(PipelineRepository.PipelineRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    leads: Effect.service(Leads.Leads),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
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

const serviceOf = ({
  opportunities,
  pipelines,
  parties,
  leads,
  unitOfWork,
  recorder,
  registry,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  const survivor = (id: Party.PartyId) =>
    Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

  /** Runs an opportunity's own command; the caller has authorised it and opens the transaction. */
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
    const first = Arr.findFirst(pipeline.stages, ({ isRetired }) => !isRetired);
    const stage = yield* stageIn(
      pipeline,
      stageId ?? Option.getOrElse(first, () => Arr.headNonEmpty(pipeline.stages)).id,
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
    yield* authorize("update", id);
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
    Effect.andThen(authorize("close", id), transact(execute(id, command, version))).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
    );

  const end = Effect.fnUntraced(function* (
    status: "won" | "lost",
    id: Opportunity.OpportunityId,
    raw: Opportunity.CloseInput,
    version?: number,
  ) {
    const { reason, note } = yield* validated(Opportunity.CloseInput, raw);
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
    yield* authorize(verb, id);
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
    create: Effect.fn("Opportunities.create")(function* (raw) {
      const input = yield* validated(Opportunity.CreateInput, raw);
      const id = yield* newId;
      yield* authorize("create", id);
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
    convertLead: Effect.fn("Opportunities.convertLead")(function* (leadId, raw, version) {
      const input = yield* validated(Opportunity.ConvertInput, raw);
      const id = yield* newId;
      yield* authorize("create", id);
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
    get: Effect.fn("Opportunities.get")(function* (id) {
      yield* authorize("read", id);
      return yield* opportunities.get(id);
    }),
    find: Effect.fn("Opportunities.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(Opportunity.ENTITY, query.extensions);
      return yield* opportunities.find(query, request);
    }),
    findRotting: Effect.fn("Opportunities.findRotting")(function* (pipelineId, request) {
      yield* authorize("list", "*");
      const { stages } = yield* pipelines.get(pipelineId);
      const now = yield* DateTime.now;
      const inactive = Arr.flatMap(stages, ({ id: stageId, rotsAfterDays }) =>
        Option.toArray(
          Option.map(rotsAfterDays, (days) => ({
            stageId,
            before: DateTime.subtract(now, { days }),
          })),
        ),
      );
      return yield* opportunities.find({ eq: { status: "open", pipelineId }, inactive }, request);
    }),
    update: Effect.fn("Opportunities.update")(function* (id, raw, version) {
      return yield* change(id, yield* validated(Opportunity.UpdateInput, raw), version);
    }),
    move: Effect.fn("Opportunities.move")(function* (id, raw, version) {
      return yield* change(id, yield* validated(Opportunity.MoveInput, raw), version);
    }),
    win: Effect.fn("Opportunities.win")(function* (id, raw = {}, version) {
      return yield* end("won", id, raw, version);
    }),
    lose: Effect.fn("Opportunities.lose")(function* (id, raw = {}, version) {
      return yield* end("lost", id, raw, version);
    }),
    reopen: Effect.fn("Opportunities.reopen")(function* (id, version) {
      return yield* close(id, new Commands.Reopen({ at: yield* DateTime.now }), version);
    }),
    archive: Effect.fn("Opportunities.archive")(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fn("Opportunities.restore")(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    forecast: Effect.fn("Opportunities.forecast")(function* (raw) {
      const input = yield* validated(Forecast.ForecastInput, raw);
      yield* authorize("forecast", "*");
      const { pipelineId } = input;
      const pipeline = yield* pipelines.get(pipelineId);
      const closing = Struct.pick(input, ["from", "to"]);
      const found = yield* everyPage((request) =>
        opportunities.find(
          {
            eq: { status: "open", pipelineId },
            ...(input.owners !== undefined && { owners: input.owners }),
            ...(Arr.isReadonlyArrayNonEmpty(Struct.keys(closing)) && { closing }),
          },
          request,
        ),
      );
      return Forecast.forecastOf(pipeline, found);
    }),
    metrics: Effect.fn("Opportunities.metrics")(function* (raw) {
      const { pipelineId, owners, from, to } = yield* validated(Forecast.MetricsInput, raw);
      yield* authorize("forecast", "*");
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

/**
 * The {@link Opportunities} service.
 *
 * @example
 * ```ts
 * import { BigDecimal, Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 * import * as LeadRepository from "@thomasfosterau/effect-biz-crm/LeadRepository";
 * import * as Leads from "@thomasfosterau/effect-biz-crm/Leads";
 * import * as LeadScoring from "@thomasfosterau/effect-biz-crm/LeadScoring";
 * import * as Opportunities from "@thomasfosterau/effect-biz-crm/Opportunities";
 * import * as OpportunityRepository from "@thomasfosterau/effect-biz-crm/OpportunityRepository";
 * import * as PipelineRepository from "@thomasfosterau/effect-biz-crm/PipelineRepository";
 * import * as Pipelines from "@thomasfosterau/effect-biz-crm/Pipelines";
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const pipelines = yield* Pipelines.Pipelines;
 *   const opportunities = yield* Opportunities.Opportunities;
 *   const probability = new Percentage.Percentage({ value: Decimal.make("60") });
 *   const pipeline = yield* pipelines.create({
 *     name: "New business",
 *     stages: [{ name: "Proposal", probability }],
 *   });
 *   const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
 *   const party = yield* parties.create({ details });
 *   yield* opportunities.create({
 *     name: "Forty chairs",
 *     pipelineId: pipeline.id,
 *     partyId: party.id,
 *     value: Money.make(Decimal.make("5000"), Currency.make("AUD")),
 *   });
 *   const { totals } = yield* opportunities.forecast({ pipelineId: pipeline.id });
 *   return totals.map(({ total, weighted }) => [
 *     BigDecimal.format(total.amount),
 *     BigDecimal.format(weighted.amount),
 *   ]);
 * });
 *
 * const layer = Layer.merge(Opportunities.layer, Pipelines.layer).pipe(
 *   Layer.provide(Leads.layer),
 *   Layer.provideMerge(Parties.layer),
 *   Layer.provide([
 *     OpportunityRepository.layerMemory,
 *     PipelineRepository.layerMemory,
 *     LeadRepository.layerMemory,
 *     LeadScoring.layerNone,
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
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
 * ).then(console.log); // [["5000", "3000"]]
 * ```
 */
export const layer: Layer.Layer<
  Opportunities,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Opportunities, Effect.map(dependencies, serviceOf));
