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

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import * as Tenancy from "../Tenancy.js";
import type * as Parties from "../party/Parties.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Forecast from "./Forecast.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Lead from "./Lead.js";
import * as Opportunity from "./Opportunity.js";
import * as Pipeline from "./Pipeline.js";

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
    query: Opportunity.OpportunityQuery,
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
  "@effect-biz/crm/Opportunities/Opportunities",
) {}

/**
 * What a provider writes of the service. It is called only by those who may, with input
 * that was checked, and converts a lead as the caller.
 */
export type Implementation = Service;

/**
 * The service over a provider, which validates each input and asks the
 * `Authorizer` before it calls it.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Opportunities.create")(function* (raw) {
        const input = yield* validated(Opportunity.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      convertLead: Effect.fn("Opportunities.convertLead")(function* (leadId, raw, version) {
        const input = yield* validated(Opportunity.ConvertInput, raw);
        yield* authorize("create", "*");
        return yield* provider.convertLead(leadId, input, version);
      }),
      get: Effect.fn("Opportunities.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Opportunities.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      findRotting: Effect.fn("Opportunities.findRotting")(function* (pipelineId, request) {
        yield* authorize("list", "*");
        return yield* provider.findRotting(pipelineId, request);
      }),
      update: Effect.fn("Opportunities.update")(function* (id, raw, version) {
        const input = yield* validated(Opportunity.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      move: Effect.fn("Opportunities.move")(function* (id, raw, version) {
        const input = yield* validated(Opportunity.MoveInput, raw);
        yield* authorize("update", id);
        return yield* provider.move(id, input, version);
      }),
      win: Effect.fn("Opportunities.win")(function* (id, raw = {}, version) {
        const input = yield* validated(Opportunity.CloseInput, raw);
        yield* authorize("close", id);
        return yield* provider.win(id, input, version);
      }),
      lose: Effect.fn("Opportunities.lose")(function* (id, raw = {}, version) {
        const input = yield* validated(Opportunity.CloseInput, raw);
        yield* authorize("close", id);
        return yield* provider.lose(id, input, version);
      }),
      reopen: Effect.fn("Opportunities.reopen")(function* (id, version) {
        yield* authorize("close", id);
        return yield* provider.reopen(id, version);
      }),
      archive: Effect.fn("Opportunities.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Opportunities.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      forecast: Effect.fn("Opportunities.forecast")(function* (raw) {
        const input = yield* validated(Forecast.ForecastInput, raw);
        yield* authorize("forecast", "*");
        return yield* provider.forecast(input);
      }),
      metrics: Effect.fn("Opportunities.metrics")(function* (raw) {
        const input = yield* validated(Forecast.MetricsInput, raw);
        yield* authorize("forecast", "*");
        return yield* provider.metrics(input);
      }),
    };
  });
