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

import type * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import type * as Parties from "../party/Parties.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import * as Pipeline from "./Pipeline.js";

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
  "@effect-biz/crm/Pipelines/Pipelines",
) {}

/**
 * What a provider writes of the service: its methods, called only by those who may, with input that was checked.
 */
export type Implementation = Provider.Methods<Service>;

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
      create: Effect.fn("Pipelines.create")(function* (raw) {
        const input = yield* validated(Pipeline.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("Pipelines.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Pipelines.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("Pipelines.update")(function* (id, raw, version) {
        const input = yield* validated(Pipeline.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Pipelines.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Pipelines.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
